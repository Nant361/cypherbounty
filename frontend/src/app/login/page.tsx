import { LoginChoices } from "@/components/login-choices";
import styles from "@/components/login.module.css";

export const metadata = { title: "Log in" };
export default function Page() {
  return <div className={styles.page}>
    <header><h1>Log in as</h1><p>Choose a role, then connect your wallet.</p></header>
    <LoginChoices/>
  </div>;
}
