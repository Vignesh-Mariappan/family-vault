import { auth } from "../src/test/fakeFirebase";
export const { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signInWithRedirect, getRedirectResult, signOut } = auth;
export type User = import("../src/test/fakeFirebase").FakeUser;
