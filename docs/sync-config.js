// Settings for cloud sync. There are two independent ways to sign in; leave a part empty to turn it off.
// None of this is secret: it only says where the services are. Each user's data is protected server-side
// (Firestore rules in firestore.rules for Google accounts; the account server in server/ for usernames).

// Google sign-in: Firebase project settings (Firebase console > Project settings > Your apps > Web app).
// The Firebase SDK is only downloaded when someone uses Google sign-in, so username accounts keep working
// where Google is blocked.
export const firebaseConfig = {
  apiKey: "AIzaSyAmq6a8nkh60iR95ZTHs7Y1r8-JoSBJ-uk",
  authDomain: "tenkaplanner.firebaseapp.com",
  projectId: "tenkaplanner",
  appId: "1:337170495563:web:839c5bc7f7cf76eb9bf5ce",
};

// Username + password accounts: address of the account server (Cloudflare Worker in server/), no trailing slash.
// On localhost the local dev server (npx wrangler dev) is used instead.
export const accountApi = ["localhost", "127.0.0.1"].includes(location.hostname) ? "http://127.0.0.1:8787" : "https://tenkaplanner-api.kaiomm.workers.dev";
