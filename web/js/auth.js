import { initializeApp } from '../vendor/firebase-app.js';
import * as fb from '../vendor/firebase-auth.js';
import { firebaseConfig } from './config.js';

export const configured = !firebaseConfig.apiKey.startsWith('PASTE');
let auth;

/** Calls back with the signed-in person, or null. */
export function start(onChange) {
  // Google sign-in by redirect only works when the page and authDomain are the same site.
  if (location.hostname === firebaseConfig.projectId + '.web.app') {
    location.replace('https://' + firebaseConfig.authDomain + location.pathname);
    return;
  }
  auth = fb.getAuth(initializeApp(firebaseConfig));
  fb.getRedirectResult(auth).catch(e => onChange(null, friendly(e)));
  fb.onAuthStateChanged(auth, user => onChange(user && {
    uid: user.uid, email: user.email, name: user.displayName || '', verified: user.emailVerified
  }));
}

export async function google() {
  const provider = new fb.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const phone = matchMedia('(display-mode: standalone)').matches || /Android|iPhone|iPad/.test(navigator.userAgent);
  await guard(() => (phone ? fb.signInWithRedirect : fb.signInWithPopup)(auth, provider));
}

export const signIn = (email, password) => guard(() => fb.signInWithEmailAndPassword(auth, email, password));

export const register = (name, email, password) => guard(async () => {
  const { user } = await fb.createUserWithEmailAndPassword(auth, email, password);
  await fb.updateProfile(user, { displayName: name });
  await fb.sendEmailVerification(user);
});

export const resend = () => guard(() => fb.sendEmailVerification(auth.currentUser));
export const resetPassword = email => guard(() => fb.sendPasswordResetEmail(auth, email));
export const signOut = () => fb.signOut(auth);

/** True once the person has opened the link in the confirmation email. */
export async function recheck() {
  await guard(() => auth.currentUser.reload());
  if (auth.currentUser.emailVerified) await auth.currentUser.getIdToken(true);
  return auth.currentUser.emailVerified;
}

export async function token(fresh) {
  if (!auth || !auth.currentUser) throw Object.assign(new Error('Please sign in.'), { code: 'AUTH' });
  return auth.currentUser.getIdToken(fresh);
}

async function guard(work) {
  try { return await work(); } catch (e) { throw new Error(friendly(e)); }
}

function friendly(e) {
  return {
    'auth/invalid-credential': 'Wrong email or password.',
    'auth/invalid-email': 'That email address is not valid.',
    'auth/missing-password': 'Enter your password.',
    'auth/email-already-in-use': 'This email already has an account. Sign in instead.',
    'auth/weak-password': 'Use a password with at least 8 characters.',
    'auth/password-does-not-meet-requirements': 'Use a longer password with letters and numbers.',
    'auth/too-many-requests': 'Too many tries. Wait a few minutes.',
    'auth/network-request-failed': 'No internet connection.',
    'auth/popup-closed-by-user': 'The Google window was closed before sign-in finished.',
    'auth/popup-blocked': 'Your browser blocked the Google window. Allow pop-ups for this site.',
    'auth/user-disabled': 'This account has been turned off.',
    'auth/unauthorized-domain': 'This web address is not allowed in Firebase yet. Tell your admin.'
  }[e.code] || 'Sign-in did not work. Try again. (' + (e.code || e.message) + ')';
}
