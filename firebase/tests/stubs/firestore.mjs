/** Stub for 'firebase/firestore' — logic tests never touch Firestore. */
const unavailable = () => {
  throw new Error('Firestore unavailable in logic tests (stub)');
};
export const doc = unavailable;
export const getDoc = unavailable;
export const setDoc = unavailable;
export const updateDoc = unavailable;
export const onSnapshot = unavailable;
export const serverTimestamp = unavailable;
