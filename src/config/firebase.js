import { initializeApp } from "firebase/app";
import { getFirestore } from "firebase/firestore";
import { getAuth } from "firebase/auth";
import { getStorage } from "firebase/storage";
import { getFunctions, httpsCallable } from "firebase/functions";

const firebaseConfig = {
  apiKey: "AIzaSyCh4uBQgjuvjhVorTVjjiV27pVv8LX2pNk",
  authDomain: "edutrack-803e0.firebaseapp.com",
  projectId: "edutrack-803e0",
  storageBucket: "edutrack-803e0.firebasestorage.app",
  messagingSenderId: "556182154739",
  appId: "1:556182154739:web:a5cc1ff521cefbd503b686"
};

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);
export const auth = getAuth(app);
auth.languageCode = 'es';
export const storage = getStorage(app);
export const functions = getFunctions(app, 'europe-southwest1');

if (import.meta.env.DEV && typeof window !== 'undefined') {
  window.testEducaSmtp = async (port = 465) => {
    const fn = httpsCallable(functions, 'testEducaMadridSmtp');
    const res = await fn({ port });
    console.log('Resultado SMTP EducaMadrid:', res.data);
    return res.data;
  };
}
