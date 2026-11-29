import mongoose from 'mongoose';
import {env} from "./env.js"

async function connect() {
  try {
    const connectionDB = await mongoose.connect(env.MONGO_URI as string);
    console.log("mongodb connection successful", connectionDB.connection.host);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("mongoose connection failed", message);
    process.exit(1);
  }
}

export default connect;