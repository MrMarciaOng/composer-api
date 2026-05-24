import type { ChatMessage } from "./types.js";

export interface RenderedPrompt {
  text: string;
  images: Array<
    | { url: string }
    | { data: string; mimeType: string }
  >;
}

const ROLE_LABEL = {
  system: "System",
  user: "User",
  assistant: "Assistant",
  tool: "Tool",
} as const;

function partsToText(content: ChatMessage["content"]): { text: string; images: RenderedPrompt["images"] } {
  if (typeof content === "string") return { text: content, images: [] };
  if (!content) return { text: "", images: [] };
  const textParts: string[] = [];
  const images: RenderedPrompt["images"] = [];
  for (const part of content) {
    if (part.type === "text") {
      textParts.push(part.text);
    } else if (part.type === "image_url") {
      const url = part.image_url.url;
      const dataMatch = url.match(/^data:([^;]+);base64,(.+)$/);
      if (dataMatch) {
        images.push({ data: dataMatch[2]!, mimeType: dataMatch[1]! });
      } else {
        images.push({ url });
      }
    }
  }
  return { text: textParts.join("\n"), images };
}

export function renderMessages(messages: ChatMessage[]): RenderedPrompt {
  const blocks: string[] = [];
  const allImages: RenderedPrompt["images"] = [];
  let lastUserImages: RenderedPrompt["images"] = [];

  for (const msg of messages) {
    const label = ROLE_LABEL[msg.role];
    const { text, images } = partsToText(msg.content);
    if (msg.role === "user") {
      lastUserImages = images;
    } else {
      allImages.push(...images);
    }
    if (text.length === 0 && images.length === 0) continue;
    blocks.push(`[${label}]\n${text}`);
  }

  return {
    text: blocks.join("\n\n"),
    images: [...allImages, ...lastUserImages],
  };
}
