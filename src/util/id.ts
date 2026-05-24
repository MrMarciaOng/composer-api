import { nanoid } from "nanoid";

export function chatCompletionId(): string {
  return `chatcmpl-${nanoid(24)}`;
}
