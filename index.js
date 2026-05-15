import express, { json, urlencoded } from "express";
import mongoose from "mongoose";
const app = express();
import cors from "cors";
import userRouter from "./routes/users.route.js";
import "dotenv/config";

const MONGO_URL = `${process.env.MONGO_URL}/RedisDB`;

mongoose
	.connect(MONGO_URL)
	.then(() => console.log("Success✅:: MongoDB Connected Successfully"))
	.catch((err) => {
		console.error("DB connection Error❌:: ", err.message);
		process.exit(1);
	});

app.use(json());
app.use(cors());
app.use(urlencoded({ extended: true }));
app.use("/api/users", userRouter);

app.get("/", (req, res) => {
	res.send(`Hello from server ${process.pid}`);
});
// App server
const PORT = process.env.EXPRESS_PORT;
app.listen(PORT, () => {
	console.log(`Success✅:: App running at port ${PORT}`);
});
