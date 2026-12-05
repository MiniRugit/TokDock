import { capabilities } from "@/lib/keys/service";
import { json } from "../utils";

export async function GET() {
  return json({ providers: capabilities() });
}
