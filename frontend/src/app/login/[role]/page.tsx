import { notFound } from "next/navigation";
import { logins, type Login } from "@/lib/roles";
import { LoginPage } from "@/components/my-work";

type Props = { params: Promise<{role: string}> };

async function resolve({params}: Props): Promise<Login> {
  const { role } = await params;
  if (role !== "researcher" && role !== "customer" && role !== "triager") notFound();
  return role;
}

export async function generateMetadata(props: Props) {
  return { title: "Log in as " + logins[await resolve(props)].title };
}

export default async function Page(props: Props) {
  return <LoginPage role={await resolve(props)}/>;
}
