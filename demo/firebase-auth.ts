import { auth } from "../src/test/fakeFirebase";
export const { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signInWithRedirect, getRedirectResult, signOut, getIdToken } = auth;
export type User = import("../src/test/fakeFirebase").FakeUser;
