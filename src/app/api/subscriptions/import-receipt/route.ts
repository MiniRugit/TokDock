import { NextRequest } from "next/server";
import { errorMessage, errorResponse, errorStatus, json } from "@/app/api/keys/utils";
import { parseLocalReceipt } from "@/lib/subscriptions/receipt-parser";

const MAX_RECEIPT_BYTES = 1024 * 1024; // 1 MiB

export async function POST(req: NextRequest) {
  try {
    const contentType = req.headers.get("content-type") ?? "";
    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file");
      if (!(file instanceof File)) {
        return errorResponse("Missing receipt file (.pdf, .eml, or .txt)", 400);
      }
      if (file.size > MAX_RECEIPT_BYTES) {
        return errorResponse("Receipt file exceeds 1 MiB limit", 400);
      }
      const buffer = Buffer.from(await file.arrayBuffer());
      const draft = parseLocalReceipt(buffer, file.name);
      return json({ draft });
    }

    const body = (await req.json()) as { filename?: string; content?: string };
    if (!body.content || typeof body.content !== "string") {
      return errorResponse("Missing receipt content", 400);
    }
    const buffer = Buffer.from(body.content, "utf8");
    if (buffer.byteLength > MAX_RECEIPT_BYTES) {
      return errorResponse("Receipt content exceeds 1 MiB limit", 400);
    }
    const draft = parseLocalReceipt(buffer, body.filename ?? "receipt.txt");
    return json({ draft });
  } catch (error) {
    return errorResponse(errorMessage(error), errorStatus(error, 400));
  }
}
