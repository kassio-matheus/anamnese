import { issueWorkspaceAccess } from "../server/security.js";

const email = process.env.GEMINIOS_EMAIL;
if (!email || !process.env.APP_PUBLIC_URL)
  throw new Error("Informe GEMINIOS_EMAIL e APP_PUBLIC_URL.");
const url = new URL("/", process.env.APP_PUBLIC_URL);
url.hash = "acesso=" + issueWorkspaceAccess(email);
process.stdout.write(url.href);
