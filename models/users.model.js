import { Schema, model } from "mongoose";

export const usersSchema = new Schema(
	{
		name: {
			type: String,
			required: [true, "Name is required"],
			trim: true,
		},
		email: {
			type: String,
			required: [true, "Email is required"],
			unique: true,
			lowercase: true,
			trim: true,
		},
		isDeleted: {
			type: Boolean,
			default: false,
			index: true,
		},
		deletedAt: {
			type: Date,
			default: null,
		},
	},
	{
		timestamps: true,
		toJSON: {
			transform: (doc, ret) => {
				delete ret.__v;
				return ret;
			},
		},
	},
);

usersSchema.pre(/^find/, async function () {
	this.where({ isDeleted: { $ne: true } });
});

const UserModel = model("Users", usersSchema);

export default UserModel;
