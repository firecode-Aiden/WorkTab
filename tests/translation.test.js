import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeTranslationConfig,
  requestTranslations,
} from "../extension/translation-api.js";

const config = normalizeTranslationConfig({
  endpoint: "https://model.example/v1/",
  apiKey: "sample-key",
  model: "example-model",
  language: "zh-CN",
  enabled: true,
});

test("接受 API 基址、完整接口和本机 HTTP，拒绝不安全的配置", () => {
  assert.equal(config.endpoint, "https://model.example/v1/chat/completions");
  assert.equal(normalizeTranslationConfig(config).endpoint, config.endpoint);
  assert.equal(normalizeTranslationConfig({ ...config, endpoint: "http://127.0.0.1:8000/v1" }).endpoint,
    "http://127.0.0.1:8000/v1/chat/completions");
  for (const endpoint of ["http://model.example/v1", "https://user:pass@model.example/v1", "https://model.example/v1?key=abc"])
    assert.throws(() => normalizeTranslationConfig({ ...config, endpoint }));
  assert.throws(() => normalizeTranslationConfig({ ...config, apiKey: "test\nsample" }));
  assert.throws(() => normalizeTranslationConfig({ ...config, language: "invalid" }));
});

function modelResponse(content) {
  return Response.json({ choices: [{ message: { content } }] });
}

test("只传段落文本，以模型返回的编号还原顺序", async () => {
  const translations = await requestTranslations(config, ["Hello", "World"], {
    fetcher: async (url, options) => {
      assert.equal(url, config.endpoint);
      assert.equal(options.method, "POST");
      assert.equal(options.headers.Authorization, "Bearer sample-key");
      assert.equal(options.credentials, "omit");
      assert.equal(options.redirect, "error");
      const body = JSON.parse(options.body);
      assert.equal(body.model, "example-model");
      assert.deepEqual(JSON.parse(body.messages[1].content), [
        { id: 0, text: "Hello" }, { id: 1, text: "World" },
      ]);
      return modelResponse('```json\n[{"id":1,"text":"世界"},{"id":0,"text":"你好"}]\n```');
    },
  });
  assert.deepEqual(translations, ["你好", "世界"]);
});

test("响应缺少段落或编号重复时不渲染错误译文", async () => {
  for (const content of [
    "unexpected",
    '[{"id":0,"text":"你好"}]',
    '[{"id":0,"text":"你好"},{"id":0,"text":"世界"}]',
    '[{"id":0,"text":"你好"},{"id":1,"text":""}]',
  ]) {
    await assert.rejects(requestTranslations(config, ["Hello", "World"], {
      fetcher: async () => modelResponse(content),
    }), /返回.*译文/);
  }
});

test("限制单批大小，认证错误不会泄露模型服务器响应", async () => {
  await assert.rejects(requestTranslations(config, ["a".repeat(10000)], {
    fetcher: async () => assert.fail("超限文本不应进入 API"),
  }), /批次/);
  await assert.rejects(requestTranslations(config, ["Hello"], {
    fetcher: async () => new Response("PRIVATE server error", { status: 401 }),
  }), (error) => /401.*API Key/.test(error.message) && !error.message.includes("PRIVATE"));
});
