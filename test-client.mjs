import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "http://localhost:3000/v1",
  apiKey: process.env.CURSOR_API_KEY,
});

const r = await client.chat.completions.create({
  model: "composer-2.5",
  messages: [{ role: "user", content: "Hello which model and version are you?" }],
});

console.log(r.choices[0].message.content);
