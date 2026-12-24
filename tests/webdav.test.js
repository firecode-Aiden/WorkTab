import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {
  syncDocument,
  testConnection,
  normalizeConfig,
} from "../extension/webdav.js";
import { createDefaultDocument, applyOperation } from "../extension/model.js";

async function serverFixture(t) {
  const state = {
    document: null,
    revision: 0,
    puts: 0,
    conflict: false,
    alwaysConflict: false,
    auth: true,
    invalid: false,
    noEtag: false,
    xml: false,
    downloadRedirect: false,
    downloadDelay: 0,
    downloadHits: 0,
    downloadStatus: 200,
    uploadRedirect: false,
    downloadAborted: false,
  };
  const server = http.createServer(async (req, res) => {
    if (
      state.auth &&
      req.headers.authorization !==
        "Basic " + Buffer.from("用户:密码").toString("base64")
    ) {
      res.writeHead(401).end();
      return;
    }
    if (req.url === "/dav/" && req.method === "PROPFIND") {
      res.writeHead(207).end("<multistatus/>");
      return;
    }
    if (req.url === '/download/signed.json') {
      state.downloadHits++;
      if (req.method !== 'GET') { res.writeHead(405).end(); return; }
      res.writeHead(state.downloadStatus, { ETag: '"download-storage-etag"' }).end(JSON.stringify(state.document));
      return;
    }
    if (req.url !== "/dav/worktab-sync.json") {
      res.writeHead(404).end();
      return;
    }
    if (req.method === "GET") {
      if (state.downloadAborted) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.write('{');
        setTimeout(() => res.destroy(), 10);
        return;
      }
      if (state.downloadDelay) await new Promise(resolve => setTimeout(resolve, state.downloadDelay));
      if (state.document && state.downloadRedirect) {
        res.writeHead(302, { Location: '/download/signed.json' }).end();
        return;
      }
      if (state.xml) {
        res.writeHead(207, { 'Content-Type': 'application/xml' }).end('<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response/></d:multistatus>');
        return;
      }
      if (state.invalid) {
        res.writeHead(200).end("{bad");
        return;
      }
      if (!state.document) {
        res.writeHead(404).end();
        return;
      }
      res
        .writeHead(200, state.noEtag ? {} : { ETag: `"${state.revision}"` })
        .end(JSON.stringify(state.document));
      return;
    }
    if (req.method === "PUT") {
      if (state.uploadRedirect) {
        res.writeHead(307, { Location: '/download/signed.json' }).end();
        return;
      }
      state.puts++;
      if (state.alwaysConflict || state.conflict) {
        state.conflict = false;
        state.document = applyOperation(
          state.document || createDefaultDocument(),
          {
            type: "upsert",
            collection: "todos",
            value: { id: "concurrent", text: "另一设备修改", done: false },
          },
        );
        state.revision++;
        res.writeHead(412).end();
        return;
      }
      if (
        (req.headers["if-none-match"] === "*" && state.document) ||
        (req.headers["if-match"] &&
          req.headers["if-match"] !== `"${state.revision}"`)
      ) {
        res.writeHead(412).end();
        return;
      }
      let body = "";
      for await (const chunk of req) body += chunk;
      state.document = JSON.parse(body);
      state.revision++;
      res.writeHead(201).end();
      return;
    }
    res.writeHead(405).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return {
    state,
    config: {
      url: `http://127.0.0.1:${server.address().port}/dav/`,
      username: "用户",
      password: "密码",
      enabled: true,
    },
  };
}

test("首次上传和第二台设备下载，包括 Unicode 认证", async (t) => {
  const { state, config } = await serverFixture(t);
  const doc = applyOperation(createDefaultDocument(), {
    type: "upsert",
    collection: "todos",
    value: { id: "one", text: "同步待办", done: false },
  });
  await syncDocument(config, async () => doc);
  const result = await syncDocument(config, async () =>
    createDefaultDocument(),
  );
  assert.equal(result.document.todos[0].text, "同步待办");
  assert.equal(state.puts, 1, "没有变更时不重复上传");
});
test("连接测试不写入文件", async (t) => {
  const { state, config } = await serverFixture(t);
  await testConnection(config);
  assert.equal(state.puts, 0);
  assert.equal(state.document, null);
});
test("ETag 冲突重新读取，合并另一设备修改后重试", async (t) => {
  const { state, config } = await serverFixture(t);
  state.document = createDefaultDocument();
  state.conflict = true;
  const local = applyOperation(createDefaultDocument(), {
    type: "upsert",
    collection: "todos",
    value: { id: "local", text: "本地修改", done: false },
  });
  const result = await syncDocument(config, async () => local);
  assert.deepEqual(
    result.document.todos.map((item) => item.id),
    ["concurrent", "local"],
  );
  assert.equal(state.puts, 2);
});
test("同步读取最新本地内容，避免网络等待期间的修改丢失", async (t) => {
  const { state, config } = await serverFixture(t);
  let calls = 0;
  const result = await syncDocument(config, async () => {
    calls++;
    return applyOperation(createDefaultDocument(), {
      type: "upsert",
      collection: "todos",
      value: { id: "latest", text: "最新本地修改", done: false },
    });
  });
  assert.equal(result.document.todos[0].text, "最新本地修改");
  assert.ok(calls >= 1);
  assert.equal(state.document.todos.length, 1);
});
test("认证失败有明确错误", async (t) => {
  const { config } = await serverFixture(t);
  await assert.rejects(
    syncDocument({ ...config, password: "wrong" }, async () =>
      createDefaultDocument(),
    ),
    /账号或密码/,
  );
});
test("非法远端内容不会被本地覆盖", async (t) => {
  const { state, config } = await serverFixture(t);
  state.invalid = true;
  await assert.rejects(
    syncDocument(config, async () => createDefaultDocument()),
    /远端数据/,
  );
  assert.equal(state.puts, 0);
});

test('XML 目录响应给出中文诊断，不能当作不存在而覆盖', async (t) => {
  const { state, config } = await serverFixture(t);
  state.xml = true;
  await assert.rejects(syncDocument(config, async () => createDefaultDocument()), /XML.*worktab-sync\.json/);
  assert.equal(state.puts, 0);
});

test('文件下载重定向可以读取，上传仍回原 WebDAV 地址且不用下载端 ETag', async (t) => {
  const { state, config } = await serverFixture(t);
  state.document = createDefaultDocument();
  state.downloadRedirect = true;
  const local = applyOperation(createDefaultDocument(), {
    type: 'upsert', collection: 'todos', value: { id: 'redirect-local', text: '重定向后同步', done: false },
  });
  const result = await syncDocument(config, async () => local);
  assert.equal(result.document.todos[0].text, '重定向后同步');
  assert.equal(state.downloadHits, 1);
  assert.equal(state.puts, 1);
  assert.equal(result.protectedWrite, false);
});

test('目录可访问但读取超过旧 15 秒限制时仍能同步', async (t) => {
  const { state, config } = await serverFixture(t);
  state.document = createDefaultDocument();
  state.downloadDelay = 16000;
  await testConnection(config);
  const result = await syncDocument(config, async () => createDefaultDocument());
  assert.equal(result.document.version, state.document.version);
});

test('下载跳转后 404 不能当成新文件覆盖原地址', async (t) => {
  const { state, config } = await serverFixture(t);
  state.document = createDefaultDocument();
  state.downloadRedirect = true;
  state.downloadStatus = 404;
  await assert.rejects(syncDocument(config, async () => createDefaultDocument()), /下载跳转.*不存在/);
  assert.equal(state.puts, 0);
});

test('PUT 不跟随重定向，不向下载端发送同步数据', async (t) => {
  const { state, config } = await serverFixture(t);
  state.uploadRedirect = true;
  await assert.rejects(syncDocument(config, async () => createDefaultDocument()), /上传同步文件（PUT）失败/);
  assert.equal(state.downloadHits, 0);
  assert.equal(state.document, null);
});

test('读取正文中断时提示 GET 阶段且不覆盖远端', async (t) => {
  const { state, config } = await serverFixture(t);
  state.downloadAborted = true;
  await assert.rejects(syncDocument(config, async () => createDefaultDocument()), /读取同步文件（GET）失败/);
  assert.equal(state.puts, 0);
});

test('等待文件时主动取消仍然有效', async (t) => {
  const { state, config } = await serverFixture(t);
  state.downloadDelay = 200;
  const controller = new AbortController();
  const pending = syncDocument(config, async () => createDefaultDocument(), controller.signal);
  setTimeout(() => controller.abort(), 30);
  await assert.rejects(pending, /同步已取消/);
  assert.equal(state.puts, 0);
});
test("连续冲突有限重试", async (t) => {
  const { state, config } = await serverFixture(t);
  state.alwaysConflict = true;
  const local = applyOperation(createDefaultDocument(), {
    type: "upsert",
    collection: "todos",
    value: { id: "pending", text: "等待上传", done: false },
  });
  await assert.rejects(
    syncDocument(config, async () => local),
    /冲突/,
  );
  assert.equal(state.puts, 3);
});
test("没有 ETag 的服务能够同步并报告保护限制", async (t) => {
  const { state, config } = await serverFixture(t);
  state.document = createDefaultDocument();
  state.noEtag = true;
  const result = await syncDocument(config, async () =>
    createDefaultDocument(),
  );
  assert.equal(result.protectedWrite, false);
});
test("配置拒绝内嵌凭据、查询参数和无效目录，规范化尾部斜杠", () => {
  assert.throws(
    () => normalizeConfig({ url: "https://user:pass@example.com/dav/" }),
    /网址/,
  );
  assert.throws(
    () => normalizeConfig({ url: "https://example.com/dav/?x=1" }),
    /参数/,
  );
  assert.equal(
    normalizeConfig({
      url: "https://example.com/dav",
      username: "",
      password: "",
    }).url,
    "https://example.com/dav/",
  );
});
