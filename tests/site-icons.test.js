import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {
  extractIconCandidates,
  fetchSiteIcon,
} from "../extension/site-icons.js";

test("从图标声明和相对地址提取候选，支持 SVG 并拒绝脚本地址", () => {
  const html = `<link href='/large.png?x=1&amp;y=2' rel='apple-touch-icon'><link rel="shortcut icon" href="/small.ico"><link rel="icon" href="javascript:alert(1)"><link rel="icon" type="image/svg+xml" href="/image.svg">`;
  assert.deepEqual(extractIconCandidates(html, "https://example.com/docs/"), [
    "https://example.com/large.png?x=1&y=2",
    "https://example.com/small.ico",
    "https://example.com/image.svg",
    "https://example.com/favicon.ico",
  ]);
});

async function fixture(t, content) {
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push({
      url: req.url,
      cookie: req.headers.cookie,
      auth: req.headers.authorization,
    });
    if (req.url === "/")
      res.writeHead(200, { "Content-Type": "text/html" }).end(content);
    else if (req.url === "/icon.png" || req.url === "/favicon.ico")
      res
        .writeHead(200, { "Content-Type": "image/png" })
        .end(Buffer.from("iVBORw0KGgo=", "base64"));
    else if (req.url === "/favicon.svg")
      res
        .writeHead(200, { "Content-Type": "image/svg+xml" })
        .end(
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#111214"/></svg>',
        );
    else if (req.url === "/redirect")
      res.writeHead(302, { Location: "https://other.example/icon.png" }).end();
    else res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { url: `http://127.0.0.1:${server.address().port}/`, requests };
}
test("实际下载同站图标，不发送认证信息", async (t) => {
  const { url, requests } = await fixture(
    t,
    '<link rel="icon" href="/icon.png">',
  );
  const result = await fetchSiteIcon(url, async () => true);
  assert.equal(result.mime, "image/png");
  assert.equal(result.base64, "iVBORw0KGgo=");
  assert.ok(requests.every((item) => !item.cookie && !item.auth));
});
test("跨域图标未授权时返回授权地址，不发出请求", async (t) => {
  const { url } = await fixture(
    t,
    '<link rel="icon" href="https://cdn.example/logo.png">',
  );
  const result = await fetchSiteIcon(
    url,
    async (target) => new URL(target).hostname === "127.0.0.1",
  );
  assert.equal(result.needsPermission, "https://cdn.example/");
});
test("没有声明时自动尝试 favicon.ico", async (t) => {
  const { url, requests } = await fixture(t, "<html></html>");
  const result = await fetchSiteIcon(url, async () => true);
  assert.match(result.source, /favicon.ico$/);
  assert.equal(requests.length, 2);
});
test("图片重定向不隐式访问新主机，回退站点默认图标", async (t) => {
  const { url } = await fixture(t, '<link rel="icon" href="/redirect">');
  const result = await fetchSiteIcon(url, async () => true);
  assert.match(result.source, /favicon.ico$/);
});
test("主机未授权时不访问目标网站", async () => {
  await assert.rejects(
    fetchSiteIcon("https://example.com/", async () => false),
    /权限/,
  );
});

test("网站仅声明 SVG 时获取 SVG，不误用返回网页的默认图标", async (t) => {
  const { url } = await fixture(
    t,
    '<link rel="icon" href="/favicon.svg" type="image/svg+xml">',
  );
  const result = await fetchSiteIcon(url, async () => true);
  assert.equal(result.mime, "image/svg+xml");
  assert.match(result.source, /favicon.svg$/);
  assert.match(Buffer.from(result.base64, "base64").toString(), /<svg/);
});

test("前端无法解码的候选可以排除，继续请求有效 favicon", async (t) => {
  const { url, requests } = await fixture(
    t,
    '<link rel="icon" href="/icon.png">',
  );
  const first = await fetchSiteIcon(url, async () => true);
  const fallback = await fetchSiteIcon(url, async () => true, [first.source]);
  assert.match(fallback.source, /favicon.ico$/);
  assert.ok(requests.some((item) => item.url === "/favicon.ico"));
});

test("工具栏优先读取浏览器 favicon，无需重新下载网页", async (t) => {
  const { url, requests } = await fixture(t, '<link rel="icon" href="/favicon.svg">');
  const result = await fetchSiteIcon(url, async () => true, [], url + "icon.png");
  assert.equal(result.source, url + "icon.png");
  assert.deepEqual(requests.map(item => item.url), ["/icon.png"]);
});

test("浏览器 favicon 在未授权 CDN 时不发送请求", async (t) => {
  const { url, requests } = await fixture(t, "<html></html>");
  const result = await fetchSiteIcon(url, async target => target.startsWith(url), [], "https://cdn.example/browser.png");
  assert.equal(result.needsPermission, "https://cdn.example/");
  assert.equal(requests.length, 0);
});
