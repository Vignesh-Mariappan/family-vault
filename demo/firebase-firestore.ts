import { firestore } from "../src/test/fakeFirebase";
export const {
  getFirestore, doc, collection, where, query, arrayUnion, arrayRemove, deleteField, Timestamp,
  DocumentReference, getDoc, getDocs, setDoc, updateDoc, deleteDoc, onSnapshot, runTransaction,
} = firestore;
export type Unsubscribe = () => void;
