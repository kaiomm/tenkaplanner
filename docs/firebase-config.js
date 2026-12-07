// Firebase project settings for Google sign-in and cloud sync (see README.md, "Cloud sync setup").
// Paste the config object from Firebase console > Project settings > Your apps > Web app.
// These values are not secret: they only identify the project. Access to each user's data is
// protected by the Firestore rules in firestore.rules (each signed-in user can only read and write their own copy).
// While apiKey is empty, the page works as before, saving only in the browser, and the sign-in button stays hidden.
export const firebaseConfig = {
  apiKey: "",
  authDomain: "",
  projectId: "",
  appId: "",
};
