import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { onCall } from "firebase-functions/v2/https";
import { joinDemoWorkspace as handler } from "./joinDemoWorkspace.js";

initializeApp();

export const joinDemoWorkspace = onCall({ enforceAppCheck: true }, request =>
  handler(request, { db: getFirestore() }));
