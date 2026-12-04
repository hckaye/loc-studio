// 逆翻訳と、翻訳の判定を試すための、OpenAI 互換の API のまね（chat/completions だけ）。本物の LLM にはつながない。
// - 判定（送られた文章が「原文（」で始まるとき）: 送られた文章の「原文」と「訳文」で、<…> の形のタグの数を比べ、
//   同じなら OK、違えば NG と、理由を返す（意味は見ていない）。
// - 逆翻訳（それ以外）: 返事は、送られた文章の先頭に「（逆翻訳のまね）」を付けたもの。
// モデルの名前と、推論の強さ（reasoning_effort）は、返事を変えない。受けたことが分かるように、標準出力に出す。
// 受けた要求は、標準出力に 2 行ずつ出す（PARAMS にモデルと推論の強さ、続けて、逆翻訳は REQUEST、判定は JUDGE に文章）。
// 使い方: node sample_projects/label-json/mock-llm/server.mjs [--port 4011]
import http from "node:http";

const at = process.argv.indexOf("--port");
const port = at >= 0 ? Number(process.argv[at + 1]) : 4011;

const server = http.createServer((req, res) => {
  if (req.method !== "POST" || !req.url?.endsWith("/chat/completions")) {
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "POST /v1/chat/completions だけに答えます。" }));
    return;
  }
  let raw = "";
  req.on("data", (chunk) => (raw += chunk));
  req.on("end", () => {
    let user = "";
    let model = "";
    let effort = "";
    try {
      const body = JSON.parse(raw);
      user = String(body.messages?.find((m) => m.role === "user")?.content ?? "");
      model = String(body.model ?? "");
      effort = String(body.reasoning_effort ?? "");
    } catch {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "JSON として読めません。" }));
      return;
    }
    console.log(`PARAMS ${JSON.stringify({ model, effort })}`);
    let content = `（逆翻訳のまね）${user}`;
    if (user.startsWith("原文（")) {
      // 「原文（…）:」と「訳文（…）:」のあいだで分けて、タグの数を比べる。
      const at = user.indexOf("\n\n訳文（");
      const tags = (text) => (text.match(/<\/?[A-Za-z][^<>]*>/g) ?? []).length;
      const [source, target] = at < 0 ? [user, ""] : [user.slice(0, at), user.slice(at)];
      content = tags(source) === tags(target) ? "OK\n（判定のまね）タグの数は、原文と同じです。意味は見ていません。" : `NG\n（判定のまね）タグの数が、原文と違います（原文 ${tags(source)} 個、訳文 ${tags(target)} 個）。`;
      console.log(`JUDGE ${JSON.stringify(user)}`);
    } else console.log(`REQUEST ${JSON.stringify(user)}`);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ model, choices: [{ message: { role: "assistant", content } }] }));
  });
});

server.listen(port, "127.0.0.1", () => console.log(`逆翻訳のまねのサーバー: http://127.0.0.1:${port}/v1`));
