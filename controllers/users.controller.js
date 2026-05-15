import mongoose from "mongoose";
import UserModel from "../models/users.model.js";
import redis from "../redis/redisClient.js";

// Create User
export async function createUser(req, res) {
	try {
		const { name, email } = req.body;

		if (!name?.trim() || !email?.trim())
			return res
				.status(400)
				.json({ error: "name and email fields are required" });

		const keys = await redis.keys("users:page:*");
		if (keys.length > 0) await redis.del(keys);

		const user = new UserModel({
			name: name.trim(),
			email: email.trim().toLowerCase(),
		});
		const createdUser = await user.save();
		const userResponse = createdUser.toObject();
		delete userResponse.__v;
		delete userResponse.isDeleted;
		delete userResponse.deletedAt;

		return res.status(201).json({ success: true, data: userResponse });
	} catch (error) {
		console.error("[CreateUser Error]: ", error);

		if (error.code === 11000) {
			return res
				.status(409)
				.json({ success: false, error: "Email already exists." });
		}
		return res
			.status(500)
			.json({ success: false, error: "Internal server error." });
	}
}

// Get All Users
export async function getAllUsers(req, res) {
	try {
		const page = Math.max(1, parseInt(req.query.page) || 1);
		const limit = Math.max(1, Math.min(parseInt(req.query.limit) || 10, 100));
		const skip = (page - 1) * limit;

		const cacheKey = `users:page:${page}:limit:${limit}`;
		const lockKey = `lock:${cacheKey}`;

		// 1. Initial Cache Check
		let cachedData = await redis.get(cacheKey);
		if (cachedData) return res.status(200).json(JSON.parse(cachedData));

		// 2. MUTEX ACQUISITION (Crash-Proofing the DB)
		// NX = Only set if it doesn't exist | PX 5000 = 5 second expiry (prevents deadlocks if server crashes)
		const acquired = await redis.set(lockKey, "locked", "PX", 5000, "NX");

		if (!acquired) {
			// If we didn't get the lock, wait 200ms and retry (Polling)
			console.log("Waiting for lock...");
			await new Promise((resolve) => setTimeout(resolve, 200));
			return getAllUsers(req, res); // Recursive retry
		}

		try {
			// 3. Double-Check Cache (another request might have filled it while we waited for lock)
			cachedData = await redis.get(cacheKey);
			if (cachedData) return res.status(200).json(JSON.parse(cachedData));

			console.log("Cache Miss - Fetching from DB (Owner of Lock)");

			// 4. Fetch from MongoDB
			const [users, total] = await Promise.all([
				UserModel.find()
					.select("name email createdAt")
					.skip(skip)
					.limit(limit)
					.lean(),
				UserModel.countDocuments(),
			]);

			const responsePayload = {
				success: true,
				data: users,
				pagination: { total, page, limit, pages: Math.ceil(total / limit) },
			};

			// 5. Populate Cache (TTL 5 Minutes)
			await redis.set(cacheKey, JSON.stringify(responsePayload), "EX", 300);

			return res.status(200).json(responsePayload);
		} finally {
			// 6. CRASH-PROOF: Always release the lock in the 'finally' block
			await redis.del(lockKey);
		}
	} catch (error) {
		console.error("[GET ALL USERS CACHED ERROR]:", error);
		// FALLBACK: If Redis fails, go straight to DB so the user still gets data
		return fetchFromDbDirectly(req, res);
	}
}

// Fallback helper for Redis failure
async function fetchFromDbDirectly(req, res) {
	const users = await UserModel.find().limit(10).lean();
	return res
		.status(200)
		.json({ success: true, data: users, note: "Redis fallback active" });
}

// Get User
export async function getUser(req, res) {
	try {
		const id = req.params.id?.trim();
		if (!id || !mongoose.Types.ObjectId.isValid(id)) {
			return res
				.status(400)
				.json({ success: false, error: "Invalid or missing user ID format" });
		}
		const user = await UserModel.findById(id)
			.select("name email createdAt")
			.lean();

		if (!user)
			return res
				.status(404)
				.json({ success: false, message: "User not found" });

		return res.status(200).json({ success: true, data: user });
	} catch (error) {
		console.error(`[GetUser Error] ID: ${req.params.id}:`, error);
		return res
			.status(500)
			.json({ success: false, error: "Internal server error." });
	}
}

// update User
export async function updateUser(req, res) {
	try {
		const id = req.params.id?.trim();

		if (!id || !mongoose.Types.ObjectId.isValid(id))
			return res
				.status(400)
				.json({ error: "Invalid or missing user ID format" });

		const keys = await redis.keys("users:page:*");
		if (keys.length > 0) await redis.del(keys);

		const { name, email } = req.body;
		if (!name?.trim() || !email?.trim())
			return res
				.status(400)
				.json({ success: false, error: "Name and email are required" });

		const updatedUser = await UserModel.findByIdAndUpdate(
			id,
			{
				name: name.trim(),
				email: email.trim().toLowerCase(),
			},
			{ new: true, runValidators: true, context: "query" },
		).select("name email createdAt");

		if (!updatedUser)
			return status(404).json({ success: false, message: "user not found" });

		return res.status(200).json({ success: true, data: updatedUser });
	} catch (error) {
		console.error(`[UpdateUser Error]:`, error);

		if (error.code === 11000) {
			return res
				.status(409)
				.json({ success: false, error: "Email already in use" });
		}

		return res
			.status(500)
			.json({ success: false, error: "Internal server error." });
	}
}

// Delete User
export async function deleteUser(req, res) {
	try {
		const id = req.params.id?.trim();
		if (!id || !mongoose.Types.ObjectId.isValid(id))
			return res
				.status(400)
				.json({ success: false, error: "Invalid or missing user ID format" });

		const keys = await redis.keys("users:page:*");
		if (keys.length > 0) await redis.del(keys);

		const deletedUser = await UserModel.findById(id);

		if (!deletedUser)
			return res.status(404).json({ success: false, error: "User not found" });

		const deletedTimestamp = Date.now();
		const anonymizedEmail = `${deletedUser.email}_del_${deletedTimestamp}`;

		await UserModel.findByIdAndUpdate(id, {
			isDeleted: true,
			deletedAt: new Date(deletedTimestamp),
			email: anonymizedEmail,
		});

		return res
			.status(200)
			.json({ success: true, message: "User account deactivated." });
	} catch (error) {
		console.error("[Delete User error]: ", error);
		return res
			.status(500)
			.json({ success: false, error: "Internal server error" });
	}
}
