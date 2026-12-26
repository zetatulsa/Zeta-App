// Student and instructor accounts, stored in the studio's Firebase project.
// These settings only say which project to use. What people can read or change is
// decided by firestore.rules, which must be published in the Firebase console.
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.0/firebase-app.js";
import {
  getAuth, onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut,
  sendPasswordResetEmail, sendEmailVerification, deleteUser, reauthenticateWithCredential, EmailAuthProvider,
} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-auth.js";
import {
  getFirestore, doc, collection, setDoc, updateDoc, getDocs, onSnapshot, writeBatch, deleteField, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore.js";

const INSTRUCTOR_EMAIL = "zetatulsa@gmail.com";  // must match firestore.rules

const app = initializeApp({
  apiKey: "AIzaSyAfkjtH2T5KCS7GUmiOLQ_Iewwl0QG9660",
  authDomain: "zeta-app-e13e8.firebaseapp.com",
  projectId: "zeta-app-e13e8",
  storageBucket: "zeta-app-e13e8.firebasestorage.app",
  messagingSenderId: "113584947997",
  appId: "1:113584947997:web:6d08171877a10d817bd7f4",
});
const auth = getAuth(app);
const db = getFirestore(app);

let stop = [], stopViewing = [];
const end = list => { list.forEach(f => f()); list.length = 0; };
const newStudent = name => ({ name, email: auth.currentUser.email, adult: true, createdAt: serverTimestamp() });

async function refresh(user) {
  end(stop); end(stopViewing);
  Object.assign(acct, { ready: true, user: null, profile: undefined, instructor: false, unverified: false, problem: false, done: {}, ok: {} });
  viewing = null;
  if (user) {
    const isStudio = user.email === INSTRUCTOR_EMAIL;
    acct.user = { uid: user.uid, email: user.email };
    acct.instructor = isStudio && user.emailVerified;
    acct.unverified = isStudio && !user.emailVerified;
    const watch = (path, use) => stop.push(onSnapshot(doc(db, path, user.uid), use, () => { acct.problem = true; accountChanged(); }));
    watch("students", s => { acct.profile = s.exists() ? s.data() : null; accountChanged(); });
    watch("progress", s => {
      acct.done = s.data()?.done || {};
      if (!s.exists() && !s.metadata.fromCache) importOldChecks(user.uid);
      syncBoxes();
    });
    watch("approvals", s => { acct.ok = s.data()?.ok || {}; syncBoxes(); });
  }
  accountChanged();
}

// Check marks made on this phone before logins existed move to the first account used on it.
function importOldChecks(uid) {
  if (load("zeta-imported", false)) return;
  save("zeta-imported", true);
  const old = load("zeta-checks", {}), done = {};
  for (const k of allSkills()) if (old[k + "|me"]) done[k] = true;
  if (Object.keys(done).length) setDoc(doc(db, "progress", uid), { done }).catch(() => save("zeta-imported", false));
}

// "on" is true for a check mark, or a number of seconds for a longest hold.
const change = (path, field, uid, key, on) =>
  setDoc(doc(db, path, uid), { [field]: { [key]: on || deleteField() } }, { merge: true });

window.zeta = {
  async signUp(name, email, password) {
    acct.signingUp = true;
    try {
      const { user } = await createUserWithEmailAndPassword(auth, email, password);
      await setDoc(doc(db, "students", user.uid), newStudent(name));
      if (user.email === INSTRUCTOR_EMAIL) await sendEmailVerification(user);
    } finally { acct.signingUp = false; accountChanged(); }
  },
  finishSignUp: name => setDoc(doc(db, "students", auth.currentUser.uid), newStudent(name)),
  logIn: (email, password) => signInWithEmailAndPassword(auth, email, password),
  logOut: () => signOut(auth),
  resetPassword: email => sendPasswordResetEmail(auth, email),
  sendVerification: () => sendEmailVerification(auth.currentUser),
  async checkVerified() {
    await auth.currentUser.reload();
    if (!auth.currentUser.emailVerified) return false;
    await auth.currentUser.getIdToken(true);  // the database needs the updated sign-in
    await refresh(auth.currentUser);
    return true;
  },
  rename: name => updateDoc(doc(db, "students", auth.currentUser.uid), { name }),
  async deleteAccount(password) {
    const user = auth.currentUser;
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
    end(stop);
    const batch = writeBatch(db);
    for (const path of ["students", "progress", "approvals"]) batch.delete(doc(db, path, user.uid));
    await batch.commit();
    await deleteUser(user);
  },
  setDone: (key, on) => change("progress", "done", auth.currentUser.uid, key, on),
  setApproved: (uid, key, on) => change("approvals", "ok", uid, key, on),
  async listStudents() {
    const [people, progress, approvals] = await Promise.all(["students", "progress", "approvals"].map(p => getDocs(collection(db, p))));
    const map = (snap, field) => new Map(snap.docs.map(d => [d.id, d.data()[field] || {}]));
    const done = map(progress, "done"), ok = map(approvals, "ok");
    return people.docs.filter(d => d.id !== auth.currentUser.uid)
      .map(d => ({ uid: d.id, name: d.data().name, email: d.data().email, done: done.get(d.id) || {}, ok: ok.get(d.id) || {} }))
      .sort((a, b) => a.name.localeCompare(b.name));
  },
  watchStudent(student) {
    end(stopViewing);
    const watch = (path, field) => stopViewing.push(onSnapshot(doc(db, path, student.uid), s => {
      student[field] = s.data()?.[field] || {};
      if (viewing === student) studentChanged();
    }, () => {}));
    watch("progress", "done"); watch("approvals", "ok");
  },
  stopWatching: () => end(stopViewing),
};

onAuthStateChanged(auth, refresh);
