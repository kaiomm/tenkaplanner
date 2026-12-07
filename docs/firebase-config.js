// Firebase project settings for Google sign-in and cloud sync (see README.md, "Cloud sync setup").
// Paste the config object from Firebase console > Project settings > Your apps > Web app.
// These values are not secret: they only identify the project. Access to each user's data is
// protected by the Firestore rules in firestore.rules (each signed-in user can only read and write their own copy).
// While apiKey is empty, the page works as before, saving only in the browser, and the sign-in button stays hidden.
export const firebaseConfig = {
  apiKey: "AIzaSyAmq6a8nkh60iR95ZTHs7Y1r8-JoSBJ-uk",
  authDomain: "tenkaplanner.firebaseapp.com",
  projectId: "tenkaplanner",
  appId: "1:337170495563:web:839c5bc7f7cf76eb9bf5ce",
};
