const { app, BrowserWindow, ipcMain, dialog, Menu, shell, safeStorage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const store = require('./store.cjs');
const license = require('./license.cjs');
const { writeMaterialParquet, readMaterialParquet } = require('./materialParquet.cjs');
const { writeFmeaParquet, readFmeaParquet } = require('./fmeaParquet.cjs');
const fileEncryption = require('./fileEncryption.cjs');
const approvalServer = require('./approvalServer.cjs');
const approvalClient = require('./approvalClient.cjs');

// 打包后 @napi-rs/canvas 会被加载两次：主进程 require 解析到 app.asar 虚拟路径，
// pdfjs 的 node_utils 用 createRequire 解析到 app.asar.unpacked 真实路径。
// 同一原生库 dlopen 两次会让先加载实例的 Path2D 类注册被后加载实例覆盖，
// 之后任何 Path2D（无论来自哪个实例）传给 ctx.clip() 都会报
// "parameter 1 is not of type 'Path2D'"。仅设置 globalThis.Path2D 无法解决，
// 必须在任何 pdfjs 导入之前，把 unpacked 路径的模块缓存预填为同一份 exports。
(function seedNapiCanvasCache() {
  if (!app.isPackaged) return;
  try {
    const napi = require('@napi-rs/canvas');
    const asarEntry = require.resolve('@napi-rs/canvas');
    const unpackedEntry = asarEntry.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
    if (unpackedEntry === asarEntry) return;
    const Module = require('node:module');
    if (Module._cache[unpackedEntry]) return;
    const m = new Module(unpackedEntry, module);
    m.filename = unpackedEntry;
    m.paths = Module._nodeModulePaths(path.dirname(unpackedEntry));
    m.exports = napi;
    m.loaded = true;
    Module._cache[unpackedEntry] = m;
  } catch (e) {
    console.warn('@napi-rs/canvas 缓存预填失败：', (e && e.message) || e);
  }
})();

const UNC_ROOT = '\\\\10.1.1.245\\Product Database';
const UNC_CALC_LIB = `${UNC_ROOT}\\Theoretical Calculation Library`;
const UNC_TEST_LIB = `${UNC_ROOT}\\Experimental Test Database`;
const UNC_TRUSTED = `${UNC_ROOT}\\Trusted Data Asset Library`;
const UNC_CAE_LIB = `${UNC_ROOT}\\Virtual Verification Library`;
// 材料库位于共享盘根目录下，独立于 Product Database
const UNC_MATERIAL_LIB = '\\\\10.1.1.245\\materials library';

const KBE_ROOT = '\\\\10.1.1.245\\Knowledge & Experience Base';
// AI 公式优化：导入的训练数据归档目录
const AI_TRAIN_CORE = '\\\\10.1.1.245\\ai\\TrainCore';
// 展示路径与实际路径一致（本地映射仅在演示录制时临时启用）
const KBE_DISPLAY_ROOT = KBE_ROOT;
const kbeDisplayDir = (dir) =>
  String(dir).startsWith(KBE_ROOT) ? KBE_DISPLAY_ROOT + String(dir).slice(KBE_ROOT.length) : dir;
const KBE_THEORY = `${KBE_ROOT}\\Theoretical Knowledge Base`;
const KBE_DESIGN = `${KBE_ROOT}\\Product Design Library`;
const KBE_FMEA = `${KBE_ROOT}\\FMEA Library`;
const KBE_TRAINING = `${KBE_ROOT}\\Training`;
/** 知识经验库中「按目录浏览」的分类（白名单，避免前端传任意路径） */
const KBE_BROWSE_DIRS = {
  standards: `${KBE_ROOT}\\Standards & Specifications`,
  guidelines: `${KBE_ROOT}\\Design Guidelines`,
  lessons: `${KBE_ROOT}\\Lessons Learned`,
  papers: `${KBE_ROOT}\\Papers Patents`,
};

function libDir(libType) {
  switch (libType) {
    case 'calc': return UNC_CALC_LIB;
    case 'test': return UNC_TEST_LIB;
    case 'trusted': return UNC_TRUSTED;
    case 'cae': return UNC_CAE_LIB;
    case 'material': return UNC_MATERIAL_LIB;
    case 'theory': return KBE_THEORY;
    case 'design': return KBE_DESIGN;
    case 'fmea': return KBE_FMEA;
    case 'training': return KBE_TRAINING;
    default: return null;
  }
}
function ensureDir(dir) { if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true }); }

/**
 * 并发受限的批量异步任务：UNC 共享盘上一次性发起几十个 stat 会互相拖慢，
 * 用固定并发窗口既能提速又不会打爆网络。
 */
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return out;
}

// —— 共享盘可达性探测 ——
// UNC 共享盘离线时，Windows 对子目录同样返回 ENOENT，无法与"目录不存在"区分，
// 因此失败后统一探测共享盘根目录（\\server\share\），并缓存 5 秒避免反复等待。
const shareProbeCache = new Map();

/** 取路径所在共享盘根（UNC 下为 \\server\share\） */
function shareRootOf(dir) {
  try {
    return path.parse(dir).root || '';
  } catch {
    return '';
  }
}

/** 探测共享盘是否可达；超时 3 秒即判定不可达，避免界面长时间空等 */
async function probeShare(root, timeoutMs = 3000) {
  if (!root) return true;
  const now = Date.now();
  const hit = shareProbeCache.get(root);
  // 可达结果缓存 30 秒（避免每个页面都探测一次）；不可达只缓存 3 秒，网络恢复后能很快重新尝试
  if (hit && now - hit.at < (hit.ok ? 30000 : 3000)) return hit.ok;
  let timer = null;
  let ok = false;
  try {
    await Promise.race([
      fsp.stat(root),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
      }),
    ]);
    ok = true;
  } catch {
    ok = false;
  } finally {
    if (timer) clearTimeout(timer);
  }
  shareProbeCache.set(root, { ok, at: now });
  return ok;
}

function offlineMessage(dir) {
  return `无法访问共享盘 ${shareRootOf(dir)}，请检查网络连接或共享盘是否在线`;
}

/**
 * 读取目录并区分三种状态：
 *   ok           目录存在，返回条目
 *   missing      共享盘可达，但该子目录尚未创建（视为空库）
 *   unreachable  共享盘不可达（断网 / 无权限 / 超时）
 */
async function readdirStatus(dir) {
  try {
    return { state: 'ok', names: await fsp.readdir(dir) };
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return (await probeShare(shareRootOf(dir)))
        ? { state: 'missing', names: [] }
        : { state: 'unreachable', names: [], message: offlineMessage(dir) };
    }
    const reason = (err && (err.code || err.message)) || '未知错误';
    return {
      state: 'unreachable',
      names: [],
      message: `无法访问共享盘 ${shareRootOf(dir)}（${reason}），请检查网络或访问权限`,
    };
  }
}

/** 路径安全：判断 target 是否位于某个允许的根目录下（兼容 UNC 与盘符路径） */
function isInAnyRoot(target, roots) {
  const t = path.resolve(target);
  for (const root of roots) {
    const r = path.resolve(root);
    // path.relative 处理 UNC 和盘符路径都稳健：
    //   - 如果 t 在 r 下，返回相对路径不以 '..' 开头，也不以盘符开头
    //   - 如果 t === r，返回 '' 也应视为在根内
    if (t === r) return true;
    const rel = path.relative(r, t);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
    return true;
  }
  return false;
}

const isDev = !app.isPackaged;
const PRODUCT_TITLE = '汽车零部件数字设计平台';
/** 标准版按可执行文件名识别（打包时 productName 含「标准版」），与渲染层开关独立 */
const IS_STANDARD = app.isPackaged
  ? /标准版/.test(path.basename(process.execPath))
  : process.env.CTR_EDITION === 'standard';
const WINDOW_TITLE = IS_STANDARD ? `${PRODUCT_TITLE}（标准版）` : PRODUCT_TITLE;

let mainWindow = null;
/** 关闭守卫：是否已确认可以关闭（避免拦截自身触发的 close） */
let allowClose = false;
/** 等待渲染进程回执关闭确认的兜底计时器 */
let closeReplyTimer = null;
/** 渲染进程无响应时直接关闭窗口的超时时间（毫秒） */
const CLOSE_REPLY_TIMEOUT = 3000;

function clearCloseReplyTimer() {
  if (closeReplyTimer) {
    clearTimeout(closeReplyTimer);
    closeReplyTimer = null;
  }
}

function createWindow() {
  allowClose = false;
  clearCloseReplyTimer();
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 680,
    title: WINDOW_TITLE,
    backgroundColor: '#f5f7fa',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // 标准版打包后关闭开发者工具，避免通过 DevTools 另存预览图片绕过防护
      devTools: !(IS_STANDARD && app.isPackaged),
    },
  });

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  // 安全加固：禁止页面自行打开新窗口或跳转到外部地址，
  // 防止被注入的内容（如资料预览里的链接）把窗口导航到远程页面后获得 bridge 能力
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const allowed = isDev ? url.startsWith('http://localhost:5173') : url.startsWith('file://');
    if (!allowed) event.preventDefault();
  });

  // 关闭守卫：先询问渲染进程是否存在未保存的修改，由渲染进程回执后再决定是否关闭。
  // 若渲染进程长时间无响应（如页面卡死），超时后直接关闭，避免窗口一直关不掉。
  mainWindow.on('close', (event) => {
    if (allowClose) return;
    event.preventDefault();
    if (!mainWindow || mainWindow.isDestroyed()) return;
    try {
      mainWindow.webContents.send('app:closeRequest');
    } catch (err) {
      console.warn('发送关闭确认请求失败：', (err && err.message) || err);
      allowClose = true;
      mainWindow.close();
      return;
    }
    clearCloseReplyTimer();
    closeReplyTimer = setTimeout(() => {
      closeReplyTimer = null;
      allowClose = true;
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
    }, CLOSE_REPLY_TIMEOUT);
  });

  mainWindow.on('closed', () => {
    clearCloseReplyTimer();
    allowClose = false;
    mainWindow = null;
  });

  // 标准版：开启窗口内容保护（Windows 下走 SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)），
  // 使本窗口在系统截图、录屏、截屏工具中显示为黑色，实现「软件内预览不可截图」。
  // 需要 Windows 10 2004 及以上；老系统会退化为仅遮挡部分截屏方式。
  if (IS_STANDARD && typeof mainWindow.setContentProtection === 'function') {
    try {
      mainWindow.setContentProtection(true);
    } catch (err) {
      console.warn('开启窗口内容保护失败：', (err && err.message) || err);
    }
  }
}

function publicUser(u) {
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    role: u.role,
    createdAt: u.createdAt,
    lastLoginAt: u.lastLoginAt || null,
  };
}

// ---------- 账号 ----------
ipcMain.handle('auth:status', () => ({
  hasAdmin: store.get().users.length > 0,
  userCount: store.get().users.length,
}));

ipcMain.handle('auth:register', (_e, payload) => {
  const username = String(payload.username || '').trim();
  const password = String(payload.password || '');
  const displayName = String(payload.displayName || username).trim();

  if (username.length < 3) return { ok: false, message: '用户名至少 3 个字符' };
  if (password.length < 6) return { ok: false, message: '密码至少 6 个字符' };
  if (store.get().users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
    return { ok: false, message: '该用户名已存在' };
  }

  const user = {
    id: crypto.randomUUID(),
    username,
    displayName,
    passwordHash: bcrypt.hashSync(password, 10),
    role: store.get().users.length === 0 ? 'admin' : 'engineer',
    createdAt: new Date().toISOString(),
    lastLoginAt: null,
  };
  store.get().users.push(user);
  store.persist();
  return { ok: true, user: publicUser(user) };
});

ipcMain.handle('auth:login', (_e, payload) => {
  const username = String(payload.username || '').trim();
  const password = String(payload.password || '');
  const user = store.get().users.find((u) => u.username.toLowerCase() === username.toLowerCase());
  if (!user) return { ok: false, message: '用户名或密码错误' };
  if (!bcrypt.compareSync(password, user.passwordHash)) return { ok: false, message: '用户名或密码错误' };
  user.lastLoginAt = new Date().toISOString();
  store.persist();
  // 标准版：李华东登录后自动启动审批服务，避免导出方连接被拒
  if (IS_STANDARD && user.username === LOCAL_ACCOUNT && !approvalServer.isRunning()) {
    const port = Number(getApprovalConfig().serverPort || approvalServer.DEFAULT_PORT);
    approvalServer.start(port).then((r) => {
      if (!r.ok) console.warn(`审批服务自动启动失败：${r.message}`);
    });
  }
  return { ok: true, user: publicUser(user) };
});

ipcMain.handle('auth:list', () => store.get().users.map(publicUser));

// ---------- 计算历史 ----------
ipcMain.handle('history:save', (_e, record) => {
  const entry = {
    id: crypto.randomUUID(),
    userId: record.userId,
    username: record.username,
    projectId: record.projectId || null,
    formulaId: record.formulaId,
    formulaTitle: record.formulaTitle,
    formulaVersion: record.formulaVersion || '',
    formulaStatus: record.formulaStatus || '',
    domain: record.domain,
    inputs: record.inputs,
    outputs: record.outputs,
    note: record.note || '',
    createdAt: new Date().toISOString(),
  };
  store.get().history.unshift(entry);
  if (store.get().history.length > 2000) store.get().history.length = 2000;
  store.persist();
  return { ok: true, entry };
});

ipcMain.handle('history:list', (_e, userId) => {
  const list = store.get().history.filter((h) => h.userId === userId);
  return list;
});

ipcMain.handle('history:remove', (_e, id) => {
  const arr = store.get().history;
  const idx = arr.findIndex((h) => h.id === id);
  if (idx >= 0) arr.splice(idx, 1);
  store.persist();
  return { ok: true };
});

// ---------- 项目 ----------
ipcMain.handle('project:list', (_e, userId) =>
  store.get().projects.filter((p) => p.userId === userId),
);

ipcMain.handle('project:create', (_e, payload) => {
  const customer = String(payload.customer || '').trim();
  const code = String(payload.code || '').trim();
  const version = String(payload.version || '').trim();
  if (!customer || !code) return { ok: false, message: '客户和项目代号均不能为空' };
  const name = `${customer} ${code}`;
  const dup = store.get().projects.some(
    (p) => p.userId === payload.userId && p.name === name && (p.version || '') === version,
  );
  if (dup) return { ok: false, message: version ? `已存在同名同版本项目（${version}）` : '已存在同名项目' };
  const project = {
    id: crypto.randomUUID(),
    userId: payload.userId,
    customer,
    code,
    name,
    version,
    product: String(payload.product || '').trim(),
    description: String(payload.description || '').trim(),
    createdAt: new Date().toISOString(),
  };
  store.get().projects.push(project);
  store.persist();
  return { ok: true, project };
});

ipcMain.handle('project:remove', (_e, id) => {
  const s = store.get();
  const idx = s.projects.findIndex((p) => p.id === id);
  if (idx >= 0) s.projects.splice(idx, 1);
  // 项目删除后，其下计算记录转为「未绑定项目」而不是一并删除，避免误删数据
  for (const h of s.history) {
    if (h.projectId === id) h.projectId = null;
  }
  store.persist();
  return { ok: true };
});

// ---------- 实验库（LabStore 快照持久化） ----------
ipcMain.handle('lab:get', () => store.get().lab ?? null);

ipcMain.handle('lab:set', (_e, snapshot) => {
  try {
    store.get().lab = snapshot ?? null;
    store.persist();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

// ---------- 产品定义库（产品族 / 型号 / 需求 / 参数 / 基线） ----------
ipcMain.handle('product:get', () => store.get().product ?? null);
ipcMain.handle('product:set', (_e, snapshot) => {
  try {
    store.get().product = snapshot ?? null;
    store.persist();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

// ---------- AI 公式优化：标定记录（草稿 / 审核 / 发布） ----------
ipcMain.handle('ai:listCalibrations', () => store.get().aiCalibrations ?? []);

ipcMain.handle('ai:saveCalibrations', (_e, list) => {
  try {
    if (!Array.isArray(list)) return { ok: false, message: '标定记录格式不正确' };
    store.get().aiCalibrations = list;
    store.persist();
    return { ok: true };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

/**
 * 归档「AI 公式优化」导入的数据：
 *   <AI_TRAIN_CORE>/datasets/<时间戳>-<文件名>/
 *     source.xlsx   原始导入文件
 *     data.csv      映射后的频率 / TL 数据
 *     meta.json     公式、字段映射、几何参数、指纹等
 */
ipcMain.handle('ai:saveTrainingData', async (_e, payload) => {
  try {
    if (!payload || typeof payload.fileName !== 'string' || !Array.isArray(payload.csv)) {
      return { ok: false, message: '归档数据格式不正确' };
    }
    const pad = (n) => String(n).padStart(2, '0');
    const d = new Date();
    const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(
      d.getMinutes(),
    )}${pad(d.getSeconds())}`;
    const base = String(payload.fileName)
      .replace(/\.[^.]+$/, '')
      .replace(/[\\/:*?"<>|\s]+/g, '_')
      .slice(0, 80) || 'dataset';
    const dir = path.join(AI_TRAIN_CORE, 'datasets', `${stamp}-${base}-${d.getTime().toString(36)}`);
    await fsp.mkdir(dir, { recursive: true });

    const ext = (path.extname(payload.fileName) || '.dat').toLowerCase();
    if (payload.buffer) {
      await fsp.writeFile(path.join(dir, `source${ext}`), Buffer.from(new Uint8Array(payload.buffer)));
    }
    await fsp.writeFile(
      path.join(dir, 'data.csv'),
      ['frequency_hz,tl_db', ...payload.csv].join('\r\n'),
      'utf8',
    );
    await fsp.writeFile(
      path.join(dir, 'meta.json'),
      JSON.stringify({ archivedAt: new Date().toISOString(), ...payload.meta }, null, 2),
      'utf8',
    );
    return { ok: true, dir };
  } catch (err) {
    return {
      ok: false,
      message: `写入 ${AI_TRAIN_CORE} 失败：${String((err && err.message) || err)}`,
    };
  }
});

// ---------- 授权 ----------
ipcMain.handle('license:info', () => {
  const mc = license.machineCode();
  const lic = store.get().settings.license;
  return {
    machineCode: mc,
    activated: !!(lic && lic.activated),
    activatedAt: lic ? lic.activatedAt : null,
  };
});

ipcMain.handle('license:activate', (_e, code) => {
  if (!license.verify(code)) return { ok: false, message: '授权码与本机机器码不匹配' };
  store.get().settings.license = { code: String(code), activated: true, activatedAt: new Date().toISOString() };
  store.persist();
  return { ok: true };
});

// ---------- 标准版审批（李华东审批服务端 / 导出方客户端） ----------
globalThis.__approvalNewRequest = (req) => {
  // 通知渲染层有新审批请求，触发弹窗
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('approval:newRequest', req);
  }
};

/** 通知渲染层「正在等待审批」状态，让导出方看到明确提示而不是无反应 */
function sendApprovalProgress(phase, fileName) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('approval:progress', { phase, fileName: fileName || '' });
  }
}

const LOCAL_ACCOUNT = '李华东';
/** 解密账号（审批服务）固定 IP：导出方默认连这里，无需逐台配置 */
const DEFAULT_APPROVAL_HOST = '10.1.1.246';

function isApprovalAdmin(username) {
  return username === LOCAL_ACCOUNT;
}

function getApprovalConfig() {
  const saved = store.get().settings.approval || {};
  return {
    hostname: saved.hostname || DEFAULT_APPROVAL_HOST,
    port: Number(saved.port || approvalServer.DEFAULT_PORT),
    serverPort: Number(saved.serverPort || approvalServer.DEFAULT_PORT),
  };
}

/** 解析网段白名单文本（逗号/空格分隔），非法项忽略 */
function parseCidrList(input) {
  return String(input || '')
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter((s) => /^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$/.test(s))
    .map((s) => (s.includes('/') ? s : `${s}/32`));
}

function hashBytes(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * 审批通过并写出 .ctre 后，询问是否同时保存一份明文副本。
 * 明文仅在用户明确选择时写出，保存位置由用户指定，便于本机直接打开查看。
 */
async function offerPlainCopy(encryptedPath, token) {
  try {
    const originalName = path.basename(encryptedPath).replace(/\.ctre$/i, '');
    const choice = await dialog.showMessageBox(mainWindow, {
      type: 'question',
      title: '审批已通过',
      message: `加密文件已保存：${path.basename(encryptedPath)}`,
      detail: '是否同时解密一份明文文件？明文可用本机 PDF / Office 程序直接打开，仅保存到你选择的位置。',
      buttons: ['解密并保存明文', '仅保留加密文件'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (choice.response !== 0) return null;
    const ext = path.extname(originalName).replace('.', '');
    const save = await dialog.showSaveDialog(mainWindow, {
      title: '保存解密后的文件',
      defaultPath: originalName,
      filters: ext
        ? [{ name: '原始文件', extensions: [ext] }, { name: '所有文件', extensions: ['*'] }]
        : undefined,
    });
    if (save.canceled || !save.filePath) return null;
    const decrypted = fileEncryption.decryptBuffer(fs.readFileSync(encryptedPath), token);
    fs.writeFileSync(save.filePath, decrypted.data);
    return save.filePath;
  } catch (err) {
    await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: '解密失败',
      message: '加密文件已保存，但明文解密失败。',
      detail: String((err && err.message) || err),
      buttons: ['知道了'],
      noLink: true,
    });
    return null;
  }
}

/** 等待审批 + 拿到令牌 + 加密写盘的统一流程 */
async function approvalExport({ defaultName, displayName, bytes, operator }) {
  const res = await dialog.showSaveDialog(mainWindow, {
    title: IS_STANDARD ? (displayName ? `导出加密${displayName}` : '导出加密文件') : (displayName ? `导出${displayName}` : '导出文件'),
    defaultPath: IS_STANDARD ? fileEncryption.encryptedFileName(defaultName) : defaultName,
    filters: IS_STANDARD
      ? [{ name: 'CTR 加密文件', extensions: ['ctre'] }]
      : [{ name: '所有文件', extensions: ['*'] }],
  });
  if (res.canceled || !res.filePath) return { ok: false, canceled: true };

  // 科研版直接写盘
  if (!IS_STANDARD) {
    fs.writeFileSync(res.filePath, bytes);
    return { ok: true, filePath: res.filePath };
  }

  // 标准版：发起审批 → 等待 → 令牌 → 加密写盘
  const cfg = getApprovalConfig();
  if (!cfg.hostname || !cfg.port) {
    return { ok: false, message: '未配置审批服务地址，请在设置中填写李华东电脑的审批服务 IP 和端口' };
  }
  const waitName = displayName || path.basename(defaultName);
  sendApprovalProgress('waiting', waitName);
  try {
    const result = await approvalClient.requestApproval({
      hostname: cfg.hostname,
      port: cfg.port,
      fileName: displayName || path.basename(defaultName),
      operator: operator || store.get().currentUser?.displayName || store.get().currentUser?.username || '未知用户',
      fileHash: hashBytes(bytes),
    });
    if (!result) return { ok: false, message: '审批请求未返回有效结果' };
    if (result.status !== 'approved') {
      return { ok: false, message: '未获得审批令牌（状态：' + result.status + '）' };
    }
    if (!result.token || typeof result.token !== 'string') {
      return { ok: false, message: '审批令牌无效（缺失或格式错误），请重新发起审批' };
    }
    const target = fileEncryption.encryptedFileName(res.filePath);
    const originalName = path.basename(target).replace(/\.ctre$/i, '');
    fs.writeFileSync(target, fileEncryption.encryptBuffer(bytes, originalName, result.token));
    store.get().settings.approval.lastSecret = result.serverSecret;
    store.persist();
    // 先结束「等待审批」提示，再询问是否另存明文
    sendApprovalProgress('done', waitName);
    const plainPath = await offerPlainCopy(target, result.token);
    return {
      ok: true,
      filePath: target,
      token: result.token,
      expiresAt: result.expiresAt,
      plainPath: plainPath || undefined,
    };
  } catch (err) {
    if (err && err.__approvalRejected) {
      return { ok: false, rejected: true, message: '拒绝下载，请联系解密人员（李华东）' };
    }
    if (err && err.__approvalTimeout) {
      return { ok: false, timeout: true, message: '审批超时，请联系李华东' };
    }
    return { ok: false, message: String((err && err.message) || err) };
  } finally {
    sendApprovalProgress('done', waitName);
  }
}

// --- IPC：审批服务端（李华东电脑）---
ipcMain.handle('approval:status', (_e, username) => {
  const isApprovalAdminNow = isApprovalAdmin(username);
  const cfg = getApprovalConfig();
  const result = {
    enabled: IS_STANDARD,
    port: approvalServer.getPort() || approvalServer.DEFAULT_PORT,
    isApprovalAdmin: isApprovalAdminNow,
    serverRunning: approvalServer.isRunning(),
    ips: [],
  };
  const ifaces = os.networkInterfaces();
  result.ips = [];
  for (const list of Object.values(ifaces)) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal) result.ips.push(net.address);
    }
  }
  result.clientHost = cfg.hostname || '';
  result.clientPort = cfg.port || '';
  result.defaultHost = DEFAULT_APPROVAL_HOST;
  result.tokenTtlMs = approvalServer.TOKEN_TTL_MS;
  result.tokenTtlMin = Math.round(approvalServer.TOKEN_TTL_MS / 60000);
  return result;
});

ipcMain.handle('approval:startServer', async () => {
  if (!IS_STANDARD) return { ok: false, message: '科研版不提供审批功能' };
  const cfg = getApprovalConfig();
  const port = Number(cfg.serverPort || approvalServer.DEFAULT_PORT);
  // 启动前套用设置页保存的网段白名单
  const savedCidrs = parseCidrList(store.get().settings.approval?.allowedCidrs);
  if (savedCidrs.length) approvalServer.setAllowedCidrs(savedCidrs);
  return await approvalServer.start(port);
});

ipcMain.handle('approval:stopServer', async () => {
  return await approvalServer.stop();
});

ipcMain.handle('approval:listPending', () => approvalServer.listPending());

ipcMain.handle('approval:resolve', (_e, { requestId, action }) => {
  if (!['approve', 'reject'].includes(action)) return { ok: false, message: '操作无效' };
  return approvalServer.resolveRequest(requestId, action);
});

// --- IPC：审批客户端 ---
ipcMain.handle('approval:saveClientConfig', (_e, { hostname, port }) => {
  const h = String(hostname || '').trim();
  const p = Number(port);
  if (!h) return { ok: false, message: '审批服务 IP 不能为空' };
  if (!p || p < 1 || p > 65535) return { ok: false, message: '审批服务端口无效' };
  store.get().settings.approval = { ...store.get().settings.approval, hostname: h, port: p };
  store.persist();
  return { ok: true };
});

/** 读取审批服务端配置（端口 + 允许网段） */
ipcMain.handle('approval:getServerConfig', () => ({
  ok: true,
  serverPort: Number(store.get().settings.approval?.serverPort || approvalServer.DEFAULT_PORT),
  allowedCidrs: store.get().settings.approval?.allowedCidrs || '',
  effectiveCidrs: approvalServer.getAllowedCidrs(),
}));

/** 保存允许访问审批服务的网段（立即生效） */
ipcMain.handle('approval:setAllowedCidrs', (_e, payload) => {
  const list = parseCidrList(payload && payload.cidrs);
  if (!list.length) return { ok: false, message: '请填写至少一个有效网段，例如 10.1.1.0/24' };
  const applied = approvalServer.setAllowedCidrs(list);
  if (!applied.ok) return applied;
  store.get().settings.approval = {
    ...store.get().settings.approval,
    allowedCidrs: applied.cidrs.join(','),
  };
  store.persist(true);
  return { ok: true, cidrs: applied.cidrs };
});

/** 测试与李华东审批服务的连通性（不影响配置） */
ipcMain.handle('approval:testConnection', async (_e, payload) => {
  const cfg = getApprovalConfig();
  const hostname = String((payload && payload.hostname) || cfg.hostname || '').trim();
  const port = Number((payload && payload.port) || cfg.port || approvalServer.DEFAULT_PORT);
  return await approvalClient.probe({ hostname, port });
});

/** 本次运行内已使用过的解密令牌（一次性，防止同一令牌重复解密） */
const usedDecryptTokens = new Set();

ipcMain.handle('approval:decryptWithToken', async (_e, { token }) => {
  if (!IS_STANDARD) return { ok: false, message: '科研版不提供资料解密功能' };
  if (!token || typeof token !== 'string') return { ok: false, message: '缺少审批令牌' };
  if (usedDecryptTokens.has(token)) {
    return { ok: false, message: '该审批令牌已使用，请重新发起审批' };
  }
  // 通知审批端作废令牌；审批服务不可达时仍由令牌 5 分钟有效期兜底
  const approvalCfg = getApprovalConfig();
  if (approvalCfg && approvalCfg.hostname) {
    try {
      const port = Number(approvalCfg.port || approvalServer.DEFAULT_PORT);
      const resp = await fetch(`http://${approvalCfg.hostname}:${port}/consume-token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
        signal: AbortSignal.timeout(2500),
      });
      if (resp.status === 409) {
        usedDecryptTokens.add(token);
        return { ok: false, message: '该审批令牌已被使用，请重新发起审批' };
      }
    } catch {
      /* 网络异常：继续使用本地有效期约束，不阻断现场使用 */
    }
  }
  usedDecryptTokens.add(token);
  const selected = await dialog.showOpenDialog(mainWindow, {
    title: '选择需要解密的 .ctre 文件',
    properties: ['openFile'],
    filters: [{ name: 'CTR 加密文件', extensions: ['ctre'] }],
  });
  if (selected.canceled || !selected.filePaths[0]) return { ok: false, canceled: true };
  let decrypted;
  try {
    decrypted = fileEncryption.decryptBuffer(fs.readFileSync(selected.filePaths[0]), token);
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
  const ext = path.extname(decrypted.originalName).replace('.', '');
  const target = await dialog.showSaveDialog(mainWindow, {
    title: '保存解密后的文件',
    defaultPath: decrypted.originalName,
    filters: ext ? [{ name: '原始文件', extensions: [ext] }, { name: '所有文件', extensions: ['*'] }] : undefined,
  });
  if (target.canceled || !target.filePath) return { ok: false, canceled: true };
  try {
    fs.writeFileSync(target.filePath, decrypted.data);
    return { ok: true, filePath: target.filePath, originalName: decrypted.originalName };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

// ---------- 导出（科研版直接写盘，标准版走审批 → 令牌 → 加密写盘）----------
ipcMain.handle('export:save', async (_e, payload) => {
  const { defaultName, content, buffer, encoding } = payload || {};
  let data = content;
  if (buffer instanceof ArrayBuffer) data = Buffer.from(buffer);
  else if (buffer) data = Buffer.from(buffer);
  if (data == null) return { ok: false, message: '无内容可写' };
  const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data, encoding === 'base64' ? 'base64' : 'utf8');
  return approvalExport({
    defaultName: defaultName || 'file.txt',
    displayName: '',
    bytes,
  });
});

ipcMain.handle('file:copyOut', async (_e, payload) => {
  const { srcPath, defaultName } = payload || {};
  if (!srcPath || !fs.existsSync(srcPath)) return { ok: false, message: '源文件不存在' };
  return approvalExport({
    defaultName: defaultName || path.basename(srcPath),
    displayName: '报告副本',
    bytes: fs.readFileSync(srcPath),
  });
});

ipcMain.handle('export:docx', async (_e, payload) => {
  const { defaultName, base64 } = payload || {};
  return approvalExport({
    defaultName: defaultName || '计算书.docx',
    displayName: 'Word 计算书',
    bytes: Buffer.from(base64, 'base64'),
  });
});

ipcMain.handle('export:pdf', async (_e, payload) => {
  const { defaultName, html } = payload || {};
  const res = await dialog.showSaveDialog(mainWindow, {
    title: IS_STANDARD ? '导出加密 PDF 计算书（等待审批）' : '导出 PDF 计算书',
    defaultPath: IS_STANDARD ? fileEncryption.encryptedFileName(defaultName || '计算书.pdf') : (defaultName || '计算书.pdf'),
    filters: IS_STANDARD
      ? [{ name: 'CTR 加密文件', extensions: ['ctre'] }]
      : [{ name: 'PDF 文档', extensions: ['pdf'] }],
  });
  if (res.canceled || !res.filePath) return { ok: false, canceled: true };
  const win = new BrowserWindow({
    show: false,
    width: 794,
    height: 1123,
    webPreferences: { sandbox: true },
  });
  let pdf;
  try {
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    pdf = await win.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4',
      margins: { top: 0.6, bottom: 0.6, left: 0.7, right: 0.7 },
    });
  } finally {
    win.destroy();
  }
  if (!IS_STANDARD) {
    fs.writeFileSync(res.filePath, pdf);
    return { ok: true, filePath: res.filePath };
  }
  const cfg = getApprovalConfig();
  if (!cfg.hostname || !cfg.port) {
    return { ok: false, message: '未配置审批服务地址，请在设置中填写李华东电脑的审批服务 IP 和端口' };
  }
  sendApprovalProgress('waiting', 'PDF 计算书');
  try {
    const result = await approvalClient.requestApproval({
      hostname: cfg.hostname,
      port: cfg.port,
      fileName: 'PDF 计算书',
      fileHash: hashBytes(pdf),
      operator: store.get().currentUser?.displayName || store.get().currentUser?.username || '未知用户',
    });
    if (!result) return { ok: false, message: '审批请求未返回有效结果' };
    if (result.status !== 'approved') {
      return { ok: false, rejected: true, message: '拒绝下载，请联系解密人员（李华东）' };
    }
    if (!result.token || typeof result.token !== 'string') {
      return { ok: false, message: '审批令牌无效（缺失或格式错误），请重新发起审批' };
    }
    const target = fileEncryption.encryptedFileName(res.filePath);
    const originalName = path.basename(target).replace(/\.ctre$/i, '');
    fs.writeFileSync(target, fileEncryption.encryptBuffer(pdf, originalName, result.token));
    // 先结束「等待审批」提示，再询问是否另存明文
    sendApprovalProgress('done', 'PDF 计算书');
    const plainPath = await offerPlainCopy(target, result.token);
    return { ok: true, filePath: target, token: result.token, expiresAt: result.expiresAt, plainPath: plainPath || undefined };
  } catch (err) {
    if (err && err.__approvalRejected) return { ok: false, rejected: true, message: '拒绝下载，请联系解密人员（李华东）' };
    if (err && err.__approvalTimeout) return { ok: false, timeout: true, message: '审批超时，请联系李华东' };
    return { ok: false, message: String((err && err.message) || err) };
  } finally {
    sendApprovalProgress('done', 'PDF 计算书');
  }
});

ipcMain.handle('export:xlsx', async (_e, payload) => {
  const { defaultName, base64 } = payload || {};
  return approvalExport({
    defaultName: defaultName || '全部计算汇总.xlsx',
    displayName: 'Excel 计算汇总',
    bytes: Buffer.from(base64, 'base64'),
  });
});

/** 提取 PDF 文字层：按版面行还原文本，列间距较大时补空格（便于表格识别） */
function pdfLinesFromItems(items) {
  const cells = [];
  for (const it of items) {
    if (!it || !it.str || !it.str.trim() || !it.transform) continue;
    cells.push({ x: it.transform[4], y: it.transform[5], w: it.width || 0, s: it.str });
  }
  cells.sort((a, b) => b.y - a.y || a.x - b.x);
  const rows = [];
  for (const c of cells) {
    const row = rows.find((r) => Math.abs(r[0].y - c.y) <= 3);
    if (row) row.push(c);
    else rows.push([c]);
  }
  const lines = [];
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    let line = '';
    let prevEnd = Number.NEGATIVE_INFINITY;
    for (const c of row) {
      if (line && c.x - prevEnd > 8) line += '   ';
      line += c.s;
      prevEnd = c.x + c.w;
    }
    lines.push(line.trim());
  }
  return lines.join('\n');
}

/** 读取试验报告 PDF 文本（主进程读取，规避渲染进程 file:// 下的 worker 限制） */
ipcMain.handle('test:pdfText', async (_e, filePath) => {
  try {
    if (!filePath || !fs.existsSync(filePath)) return { ok: false, message: '文件不存在' };
    // pdfjs 仅有 ESM 构建：打包后位于 app.asar.unpacked，需按文件 URL 动态引入
    const pdfjsFile = app.isPackaged
      ? path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', 'pdfjs-dist', 'legacy', 'build', 'pdf.mjs')
      : require.resolve('pdfjs-dist/legacy/build/pdf.mjs');
    const { getDocument } = await import(pathToFileURL(pdfjsFile).href);
    const data = new Uint8Array(fs.readFileSync(filePath));
    const task = getDocument({
      data,
      useSystemFonts: true,
      isEvalSupported: false,
      useWorkerFetch: false,
      disableFontFace: true,
    });
    const doc = await task.promise;
    const pages = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      pages.push(pdfLinesFromItems(content.items));
    }
    await task.destroy();
    return { ok: true, text: pages.join('\n'), pages };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

/**
 * PDF 阅读器：主进程用 pdfjs + @napi-rs/canvas 把页面渲染成 PNG（data URL）。
 * 放在主进程做，避免渲染进程在打包后的 file:// 环境下创建 Worker 受限。
 * 同一文件的文档实例与已渲染页面做缓存，翻页/缩放时不必重新解析整份 PDF。
 */
let napiCanvas = null;
let pdfRenderState = { filePath: '', task: null, doc: null, canvasFactory: null };
const pdfPageCache = new Map();
const PDF_PAGE_CACHE_MAX = 24;

/** pdfjs 与 canvas 的路径与实例（按需加载） */
async function loadPdfRenderDeps() {
  const pdfjsFile = app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', 'pdfjs-dist', 'legacy', 'build', 'pdf.mjs')
    : require.resolve('pdfjs-dist/legacy/build/pdf.mjs');
  if (!napiCanvas) {
    const napi = require('@napi-rs/canvas');
    napiCanvas = napi.createCanvas;
    // 与文件顶部 seedNapiCanvasCache 配合：pdfjs 仅在全局缺失时才 polyfill，
    // 这里再把全局类显式锁定为本实例的，双保险保证 clip/setTransform 品牌一致。
    if (napi.Path2D) globalThis.Path2D = napi.Path2D;
    if (napi.DOMMatrix) globalThis.DOMMatrix = napi.DOMMatrix;
  }
  const { getDocument } = await import(pathToFileURL(pdfjsFile).href);
  // 标准字体与 CMap 目录：pdfjs 在 Node 环境下按文件路径读取（须为正斜杠结尾）
  const pdfjsRoot = path.join(path.dirname(pdfjsFile), '..', '..').replace(/\\/g, '/');
  const canvasFactory = {
    create(width, height) {
      const canvas = napiCanvas(Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(height)));
      return { canvas, context: canvas.getContext('2d') };
    },
    reset(target, width, height) {
      if (!target) return;
      target.canvas.width = Math.max(1, Math.ceil(width));
      target.canvas.height = Math.max(1, Math.ceil(height));
    },
    destroy(target) {
      if (!target) return;
      target.canvas.width = 0;
      target.canvas.height = 0;
    },
  };
  return { getDocument, canvasFactory, pdfjsRoot };
}

/** 取得（或打开）指定 PDF 的文档实例；切换文件时释放旧实例 */
async function getPdfRenderDoc(filePath) {
  if (pdfRenderState.doc && pdfRenderState.filePath === filePath) return pdfRenderState.doc;
  if (pdfRenderState.doc) {
    try { await pdfRenderState.task.destroy(); } catch { /* 忽略释放异常 */ }
    pdfRenderState = { filePath: '', task: null, doc: null, canvasFactory: null };
    pdfPageCache.clear();
  }
  const { getDocument, canvasFactory, pdfjsRoot } = await loadPdfRenderDeps();
  const task = getDocument({
    data: new Uint8Array(await fsp.readFile(filePath)),
    canvasFactory,
    useSystemFonts: true,
    isEvalSupported: false,
    useWorkerFetch: false,
    standardFontDataUrl: `${pdfjsRoot}/standard_fonts/`,
    cMapUrl: `${pdfjsRoot}/cmaps/`,
    cMapPacked: true,
  });
  const doc = await task.promise;
  pdfRenderState = { filePath, task, doc, canvasFactory };
  return doc;
}

/** 页数与首屏尺寸（scale=1），供渲染进程做「适应宽度」计算 */
ipcMain.handle('pdf:pageInfo', async (_e, filePath) => {
  try {
    if (!filePath || !fs.existsSync(filePath)) return { ok: false, message: '文件不存在' };
    const doc = await getPdfRenderDoc(filePath);
    const page = await doc.getPage(1);
    const viewport = page.getViewport({ scale: 1 });
    return {
      ok: true,
      pageCount: doc.numPages,
      width: Math.ceil(viewport.width),
      height: Math.ceil(viewport.height),
    };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

/** 渲染指定页为 PNG：打包后落临时文件并返回 file:// 地址，开发模式返回 data URL */
ipcMain.handle('pdf:renderPage', async (_e, payload) => {
  try {
    const { filePath } = payload || {};
    if (!filePath || !(await pathExists(filePath))) return { ok: false, message: '文件不存在' };
    const wanted = Math.max(1, Math.floor(Number(payload && payload.page) || 1));
    const scale = Math.min(3, Math.max(0.1, Number(payload && payload.scale) || 1.2));
    const cacheKey = `${filePath}|${wanted}|${scale}`;
    const hit = pdfPageCache.get(cacheKey);
    if (hit) {
      return { ok: true, pageCount: hit.pageCount, page: hit.page, url: hit.url, dataUrl: hit.dataUrl };
    }

    const doc = await getPdfRenderDoc(filePath);
    const pageCount = doc.numPages;
    const pageNumber = Math.min(wanted, pageCount);
    const page = await doc.getPage(pageNumber);
    const viewport = page.getViewport({ scale });
    const width = Math.max(1, Math.ceil(viewport.width));
    const height = Math.max(1, Math.ceil(viewport.height));
    const canvas = napiCanvas(width, height);
    const canvasContext = canvas.getContext('2d');
    canvasContext.fillStyle = '#ffffff';
    canvasContext.fillRect(0, 0, width, height);
    await page.render({
      canvas,
      canvasContext,
      viewport,
      canvasFactory: pdfRenderState.canvasFactory,
    }).promise;

    let url = '';
    let dataUrl = '';
    if (isDev) {
      // 开发模式页面来自 http://localhost，无法加载 file:// 资源，仍用 data URL
      dataUrl = canvas.toDataURL('image/png');
    } else {
      // 打包后：写入临时文件并把 file:// 地址交给渲染进程，
      // 避免每页几百 KB~1MB 的 base64 在 IPC 上序列化/反序列化
      const dir = path.join(app.getPath('temp'), 'ctr-pdf-pages');
      await fsp.mkdir(dir, { recursive: true });
      const name = `${crypto.createHash('sha1').update(cacheKey).digest('hex')}.png`;
      const file = path.join(dir, name);
      const png = typeof canvas.encode === 'function' ? await canvas.encode('png') : canvas.toBuffer('image/png');
      await fsp.writeFile(file, png);
      url = pathToFileURL(file).href;
      cleanupPdfPageTmp(dir);
    }

    pdfPageCache.set(cacheKey, { pageCount, page: pageNumber, url, dataUrl });
    if (pdfPageCache.size > PDF_PAGE_CACHE_MAX) {
      const oldest = pdfPageCache.keys().next().value;
      pdfPageCache.delete(oldest);
    }
    page.cleanup();
    return { ok: true, pageCount, page: pageNumber, width, height, url, dataUrl };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

/** 异步判断路径是否存在（UNC 上避免主进程被同步 IO 卡住） */
async function pathExists(p) {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

let pdfPageTmpCleanAt = 0;
/** 清理 PDF 渲染页临时文件：仅在写入后每 5 分钟执行一次，过期阈值 30 分钟 */
function cleanupPdfPageTmp(dir) {
  const now = Date.now();
  if (now - pdfPageTmpCleanAt < 5 * 60 * 1000) return;
  pdfPageTmpCleanAt = now;
  (async () => {
    try {
      const names = await fsp.readdir(dir);
      await mapLimit(names, 8, async (n) => {
        const p = path.join(dir, n);
        try {
          const st = await fsp.stat(p);
          if (now - st.mtimeMs > 30 * 60 * 1000) await fsp.unlink(p);
        } catch {
          /* 单个文件被占用或已删除，忽略 */
        }
      });
    } catch {
      /* 目录不存在等情况忽略 */
    }
  })();
}

/**
 * 把 pdfjs 解码出的内嵌图像（kind: 1=GRAYSCALE_1BPP 2=RGB_24BPP 3=RGBA_32BPP）
 * 编码为 24 位 BMP（自底向上行序、行 4 字节对齐、RGB→BGR），供系统 OCR 解码。
 */
function encodeBmp24(img) {
  const { width: w, height: h, kind, data } = img;
  const rowSize = (w * 3 + 3) & ~3;
  const buf = Buffer.alloc(54 + rowSize * h);
  buf.write('BM', 0, 'ascii');
  buf.writeUInt32LE(buf.length, 2);
  buf.writeUInt32LE(54, 10);
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(w, 18);
  buf.writeInt32LE(h, 22);
  buf.writeUInt16LE(1, 26);
  buf.writeUInt16LE(24, 28);
  buf.writeUInt32LE(rowSize * h, 34);
  for (let y = 0; y < h; y++) {
    const dOff = 54 + (h - 1 - y) * rowSize;
    if (kind === 2) {
      const sOff = y * w * 3;
      for (let x = 0; x < w; x++) {
        buf[dOff + x * 3] = data[sOff + x * 3 + 2];
        buf[dOff + x * 3 + 1] = data[sOff + x * 3 + 1];
        buf[dOff + x * 3 + 2] = data[sOff + x * 3];
      }
    } else if (kind === 3) {
      const sOff = y * w * 4;
      for (let x = 0; x < w; x++) {
        buf[dOff + x * 3] = data[sOff + x * 4 + 2];
        buf[dOff + x * 3 + 1] = data[sOff + x * 4 + 1];
        buf[dOff + x * 3 + 2] = data[sOff + x * 4];
      }
    } else {
      const rowBytes = Math.ceil(w / 8);
      const sOff = y * rowBytes;
      for (let x = 0; x < w; x++) {
        const bit = (data[sOff + (x >> 3)] >> (7 - (x & 7))) & 1;
        const g = bit ? 255 : 0;
        buf[dOff + x * 3] = g;
        buf[dOff + x * 3 + 1] = g;
        buf[dOff + x * 3 + 2] = g;
      }
    }
  }
  return buf;
}

/** OCR 词坐标按版面行还原文本：按 y 分行、行内按 x 排序、列间距大时补空格（与 pdfLinesFromItems 同思路） */
function ocrWordsToLines(words) {
  if (!words.length) return '';
  const hs = words.map((w) => w.h).sort((a, b) => a - b);
  const medH = hs[Math.floor(hs.length / 2)] || 1;
  const wids = words.map((w) => w.w).sort((a, b) => a - b);
  const medW = wids[Math.floor(wids.length / 2)] || 1;
  const tol = Math.max(12, medH * 0.6);
  const gapLimit = medW * 0.8;
  const sorted = [...words].sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2));
  const rows = [];
  for (const w of sorted) {
    const cy = w.y + w.h / 2;
    const row = rows.find((r) => Math.abs(r.cy - cy) <= tol);
    if (row) {
      row.words.push(w);
      row.cy = (row.cy * (row.words.length - 1) + cy) / row.words.length;
    } else {
      rows.push({ cy, words: [w] });
    }
  }
  rows.sort((a, b) => a.cy - b.cy);
  return rows
    .map((row) => {
      const ws = row.words.sort((a, b) => a.x - b.x);
      let line = '';
      let prevEnd = Number.NEGATIVE_INFINITY;
      for (const w of ws) {
        if (line && w.x - prevEnd > gapLimit) line += '   ';
        line += w.text;
        prevEnd = w.x + w.w;
      }
      return line;
    })
    .join('\n');
}

/** 取 PDF 某页最大的内嵌扫描图（页面无图像时返回 null） */
async function pdfPageLargestImage(doc, pageNumber, OPS) {
  const page = await doc.getPage(pageNumber);
  const ops = await page.getOperatorList();
  let img = null;
  for (let i = 0; i < ops.fnArray.length; i++) {
    if (ops.fnArray[i] !== OPS.paintImageXObject) continue;
    const cand = await new Promise((res) => page.objs.get(ops.argsArray[i][0], res));
    if (cand && cand.data && (!img || cand.width * cand.height > img.width * img.height)) img = cand;
  }
  return img;
}

/** 用 Windows 系统 OCR 识别一张扫描图：BMP 临时文件 → WinRT OCR → 返回版面行文本与词坐标 */
async function ocrImageToText(img) {
  const tmpPath = path.join(os.tmpdir(), `ctr-ocr-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.bmp`);
  fs.writeFileSync(tmpPath, encodeBmp24(img));
  const psPath = tmpPath.replace(/'/g, "''");
  const ps = [
    '$ErrorActionPreference = "Stop"',
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    'Add-Type -AssemblyName System.Runtime.WindowsRuntime',
    '[void][Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]',
    '[void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType=WindowsRuntime]',
    '[void][Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]',
    '$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods("Public, Static") | Where-Object { $_.Name -eq "AsTask" -and $_.GetParameters().Count -eq 1 -and $_.IsGenericMethodDefinition -and $_.GetParameters()[0].ParameterType.Name -eq "IAsyncOperation``1" })[0]',
    'function Await-Op($op, $rt) { $m = $asTask.MakeGenericMethod($rt); $t = $m.Invoke($null, @($op)); $t.Wait(); return $t.Result }',
    `if (-not (Test-Path '${psPath}')) { [Console]::Error.WriteLine("IMAGE_NOT_FOUND"); exit 2 }`,
    `$file = Await-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync('${psPath}')) ([Windows.Storage.StorageFile])`,
    '$stream = Await-Op ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream, Windows.Storage, ContentType=WindowsRuntime])',
    '$decoder = Await-Op ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])',
    '$bitmap = Await-Op ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics, ContentType=WindowsRuntime])',
    '$engine = $null',
    '$zh = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | Where-Object { $_.LanguageTag -like "zh*" } | Select-Object -First 1',
    'if ($zh) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($zh) }',
    'if (-not $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }',
    'if (-not $engine) { [Console]::Error.WriteLine("NO_OCR_ENGINE"); exit 2 }',
    '$result = Await-Op ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType=WindowsRuntime])',
    'foreach ($line in $result.Lines) { foreach ($w in $line.Words) { $r = $w.BoundingRect; [Console]::Out.WriteLine(([string][int]$r.X) + "`t" + ([string][int]$r.Y) + "`t" + ([string][int]$r.Width) + "`t" + ([string][int]$r.Height) + "`t" + $w.Text) } }',
  ].join('\n');

  const encoded = Buffer.from(ps, 'utf16le').toString('base64');
  try {
    const stdout = await new Promise((resolve, reject) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
        { timeout: 120000, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
        (err, out, stderr) => {
          if (err) {
            const detail = String(stderr || '').trim();
            if (detail.includes('NO_OCR_ENGINE')) reject(new Error('系统 OCR 引擎不可用（请确认系统语言含中文）'));
            else reject(new Error(detail || String(err.message || err)));
            return;
          }
          resolve(String(out || ''));
        },
      );
    });
    const words = [];
    for (const ln of stdout.split(/\r?\n/)) {
      const parts = ln.split('\t');
      if (parts.length < 5) continue;
      const x = Number(parts[0]);
      const y = Number(parts[1]);
      const w = Number(parts[2]);
      const h = Number(parts[3]);
      const text = parts.slice(4).join('\t').trim();
      if (!text || !Number.isFinite(x) || !Number.isFinite(y)) continue;
      words.push({ x, y, w: Number.isFinite(w) ? w : 0, h: Number.isFinite(h) ? h : 0, text });
    }
    return { text: ocrWordsToLines(words), words };
  } finally {
    try { fs.unlinkSync(tmpPath); } catch {}
  }
}

/** 单元格内容校验：排除表头词、地点/结论、编号与纯数字，避免误取相邻列 */
function isLikelyTestItemCell(value) {
  const s = value.replace(/[ \t]/g, '');
  if (!s) return false;
  if (/[试实]验项目/.test(s)) return false;
  if (/^[试实]?[验]?[项]?[目]?$/.test(s)) return false; // 标签被 OCR 拆断的半截（「项目」「试验」）
  if (
    /(数量|样件编号|样品编号|试验地点|判定|备注|试验设备|规格型号|序号|试验时间|试验日期|试验人员|试验员|试验方法|试验温度|实验室温度|湿度|大气压|设备号|样品批号|接受标准|接受准则|试验要求|试验标准)/.test(
      s,
    )
  ) {
    return false;
  }
  if (/(公司|工厂|有限公司|合格|不合格|日期)/.test(s)) return false;
  if (!/^[一-鿿A-Za-z0-9·\-—（）()]{2,24}$/.test(s)) return false;
  if (/\d{3,}/.test(s)) return false;
  if ((s.match(/[一-鿿]/g) || []).length < 2) return false;
  return true;
}

/**
 * 按列坐标从词里取「试验结果」表格的试验项目：
 * 先在表头行定位「试验项目」单元格的 x 范围（含「试验」「项目」被 OCR 拆开的写法），
 * 再取该列下方（或表头/数据被合并进同一行时同行）最近一行落在列内的词。
 * 这样不会把右侧「试验地点」「判定」等列的内容误当成试验项目。
 */
function extractTestItemFromWords(words) {
  const ws = (words || []).filter((w) => w && w.text);
  if (!ws.length) return '';
  const compact = (t) => t.replace(/[ \t]/g, '');
  const hs = ws.map((w) => w.h || 0).filter((v) => v > 0).sort((a, b) => a - b);
  const medH = hs[Math.floor(hs.length / 2)] || 20;
  const tol = Math.max(10, medH * 0.6);

  // 按 y 中心聚成行
  const rows = [];
  for (const w of [...ws].sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2))) {
    const cy = w.y + w.h / 2;
    const row = rows.find((r) => Math.abs(r.cy - cy) <= tol);
    if (row) {
      row.words.push(w);
      row.cy = (row.cy * (row.words.length - 1) + cy) / row.words.length;
    } else {
      rows.push({ cy, words: [w] });
    }
  }
  rows.sort((a, b) => a.cy - b.cy);

  for (let ri = 0; ri < rows.length; ri++) {
    const row = rows[ri];
    const rw = [...row.words].sort((a, b) => a.x - b.x);
    if (!compact(rw.map((w) => w.text).join('')).includes('试验项目')) continue;

    // 行内定位「试验项目」：单字词或被拆成多段均可
    let startIdx = -1;
    let endIdx = -1;
    for (let i = 0; i < rw.length && startIdx < 0; i++) {
      let acc = compact(rw[i].text);
      for (let j = i; j < Math.min(rw.length, i + 4); j++) {
        if (j > i) acc += compact(rw[j].text);
        if (acc.includes('试验项目')) { startIdx = i; endIdx = j; break; }
        if (acc.length > 8) break;
      }
    }
    if (startIdx < 0) continue;

    const first = rw[startIdx];
    const last = rw[endIdx];

    // 表头按列间距切成单元格，验证它确实是网格表头（除「试验项目」外还有 ≥2 个表头关键字）；
    // 表单式（标签+值同行，如「试验项目 压力损失」）不在此处理，交给渲染进程文本解析
    const splitCells = (items) => {
      const out = [];
      let cur = null;
      let prev = null;
      for (const w of items) {
        if (!cur) cur = { text: w.text, x0: w.x, x1: w.x + w.w };
        else if (w.x - prev.x - prev.w > medH * 0.8) {
          out.push(cur);
          cur = { text: w.text, x0: w.x, x1: w.x + w.w };
        } else {
          cur.text += w.text;
          cur.x1 = w.x + w.w;
        }
        prev = w;
      }
      if (cur) out.push(cur);
      return out;
    };
    const headerCells = splitCells(rw);
    const gridCol = headerCells.findIndex((c) => compact(c.text).includes('试验项目'));
    if (gridCol < 0) continue;
    const otherHeaderHits = headerCells.filter(
      (c, idx) => idx !== gridCol && /(数量|样件编号|样品编号|试验地点|判定|备注|试验设备|规格型号|序号)/.test(compact(c.text)),
    ).length;

    // 标签行（表单式，如「试验项目 | 进气阻力 | 试验时间 | 2026/2/7」）：
    // 不是网格表头时，取同一行标签右侧（第二列）的第一个有效单元格
    if (otherHeaderHits < 2) {
      for (const c of headerCells.slice(gridCol + 1)) {
        const value = compact(c.text).replace(/^[：:＝=]+/, '');
        if (isLikelyTestItemCell(value)) return value;
      }
      // 标签与值粘在同一个单元格里（无列间距）时，去掉标签后取剩余部分
      const merged = compact(headerCells[gridCol].text).replace(/[试实]验项目/, '');
      const mergedValue = merged.replace(/^(名称|代号|编号)?[：:＝=]/, '');
      if (isLikelyTestItemCell(mergedValue)) return mergedValue;
      // 值单元格换行到下一行时，取下一行第一列
      if (ri + 1 < rows.length) {
        const nxt = splitCells([...rows[ri + 1].words].sort((a, b) => a.x - b.x));
        const wrapped = nxt.length ? compact(nxt[0].text).replace(/^[：:＝=]+/, '') : '';
        if (isLikelyTestItemCell(wrapped)) return wrapped;
      }
      continue;
    }

    // 网格表头：右边界取右侧表头列的起点，避免把「数量」「试验地点」列的内容算进来
    const rightCell = headerCells[gridCol + 1];
    const right = rightCell ? rightCell.x0 - 2 : last.x + last.w + medH * 0.5;

    // 表头下方的词按行聚合，逐行按列切分；跳过纯数字（序号列），取第一个像试验项目的单元格
    // 注意排除表头行自身的词：OCR 的字高/基线有抖动，表头词可能被算到「表头下方」，
    // 会拼出「试」「项目」这类半截标签被误当成试验项目
    const headerWords = new Set(row.words);
    const dataWords = ws.filter((w) => {
      if (headerWords.has(w)) return false;
      const cx = w.x + w.w / 2;
      const cy = w.y + w.h / 2;
      return cy > row.cy + tol * 0.5 && cx < right;
    });
    if (!dataWords.length) continue;

    const drows = [];
    for (const w of [...dataWords].sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2))) {
      const cy = w.y + w.h / 2;
      const r = drows.find((d) => Math.abs(d.cy - cy) <= tol);
      if (r) {
        r.words.push(w);
        r.cy = (r.cy * (r.words.length - 1) + cy) / r.words.length;
      } else {
        drows.push({ cy, words: [w] });
      }
    }
    drows.sort((a, b) => a.cy - b.cy);

    for (let k = 0; k < drows.length && k < 4; k++) {
      const cells = splitCells([...drows[k].words].sort((a, b) => a.x - b.x));
      for (const c of cells) {
        const value = compact(c.text).replace(/^[：:]+/, '');
        if (isLikelyTestItemCell(value)) return value;
      }
    }
  }
  return '';
}

/**
 * 从试验结果表格读取流量：
 * 先定位含「接受标准 / 接受准则 / 试验要求」的表头（或字段）行，
 * 再在该行及其下方各行（直到「结论」行）的整行文字里找「数字 + kg/h 或 m³/h」。
 * 试验要求可能写在相邻列（如「SC6HAU进气流量380kg/h」），因此不再限定某一列；
 * 图表坐标轴「流量kg/h 104…312」没有「数字+kg/h」相邻形式，不会误取。
 * 多个流量按出现顺序用「/」连接。
 */
function extractFlowFromWords(words) {
  const ws = (words || []).filter((w) => w && w.text);
  if (!ws.length) return { flow: '', flowUnit: '' };
  const compact = (t) => t.replace(/[ \t]/g, '');
  const hs = ws.map((w) => w.h || 0).filter((v) => v > 0).sort((a, b) => a - b);
  const medH = hs[Math.floor(hs.length / 2)] || 20;
  const tol = Math.max(10, medH * 0.6);

  // 按 y 中心聚成行
  const rows = [];
  for (const w of [...ws].sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2))) {
    const cy = w.y + w.h / 2;
    const row = rows.find((r) => Math.abs(r.cy - cy) <= tol);
    if (row) {
      row.words.push(w);
      row.cy = (row.cy * (row.words.length - 1) + cy) / row.words.length;
    } else {
      rows.push({ cy, words: [w] });
    }
  }
  rows.sort((a, b) => a.cy - b.cy);

  const FLOW_CELL = /(\d+(?:\.\d+)?)(kg|m[³3])[\/／|丨]h/gi;
  const values = [];
  let unit = '';
  const rowText = (r) =>
    compact([...r.words].sort((a, b) => a.x - b.x).map((w) => w.text).join(''));

  for (let ri = 0; ri < rows.length; ri++) {
    if (!/(接受标准|接受准则|试验要求)/.test(rowText(rows[ri]))) continue;
    for (let k = ri; k < rows.length; k++) {
      const text = rowText(rows[k]);
      if (k > ri && (/(判定及结论|判定和结论|试验结论|结论)/.test(text) || /(接受标准|接受准则|试验要求)/.test(text))) break;
      for (const m of text.matchAll(FLOW_CELL)) {
        if (!values.includes(m[1])) values.push(m[1]);
        unit = m[2].toLowerCase().startsWith('m') ? 'm³/h' : 'kg/h';
      }
    }
  }

  return { flow: values.join('/'), flowUnit: values.length ? unit : '' };
}

/**
 * 扫描件 OCR：主进程逐页提取内嵌扫描图（pdfjs operator list，无需 canvas/worker），
 * 编码为 BMP 后调用 Windows 系统 OCR（WinRT Windows.Media.Ocr，离线、支持中文），
 * 按词坐标还原来版面行返回文本。封面必读；之后逐页识别直到找到「试验项目」表格（最多 8 页），
 * 因为试验项目优先取试验结果表里的值，单靠封面「项目名称」不一定准确。
 * 通过 PowerShell -EncodedCommand 执行，避免编码与转义问题。
 * 注意：WinRT 异步对象在 PowerShell 里是原始 COM 对象（Status/GetResults 不可直接用），
 * 必须经 WindowsRuntimeSystemExtensions.AsTask 反射包装；泛型重载按参数类型名
 * "IAsyncOperation`1" 过滤（PowerShell 双引号串内反引号需写两个）。
 */
ipcMain.handle('pdf:ocrFirstPage', async (_e, filePath) => {
  try {
    if (!filePath || !fs.existsSync(filePath)) return { ok: false, message: '文件不存在' };

    const pdfjsFile = app.isPackaged
      ? path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', 'pdfjs-dist', 'legacy', 'build', 'pdf.mjs')
      : require.resolve('pdfjs-dist/legacy/build/pdf.mjs');
    const { getDocument, OPS } = await import(pathToFileURL(pdfjsFile).href);
    const data = new Uint8Array(fs.readFileSync(filePath));
    const task = getDocument({
      data,
      useSystemFonts: true,
      isEvalSupported: false,
      useWorkerFetch: false,
      disableFontFace: true,
    });

    const pagesText = [];
    let tableItem = '';
    let flow = '';
    let flowUnit = '';
    let tablePages = 0;
    try {
      const doc = await task.promise;
      const maxPages = Math.min(doc.numPages, 8);
      for (let p = 1; p <= maxPages; p++) {
        const img = await pdfPageLargestImage(doc, p, OPS);
        if (!img || !img.data) continue;
        let ocr = { text: '', words: [] };
        try {
          ocr = await ocrImageToText(img);
        } catch (err) {
          // 封面识别失败直接报错；后续页失败则不再继续扫描
          if (p === 1) return { ok: false, message: String((err && err.message) || err) };
          break;
        }
        const pageText = ocr.text;
        if (pageText) pagesText.push(pageText);
        // 试验项目取「试验结果」表格里的值（按列坐标提取，避免误取相邻列）
        if (!tableItem) tableItem = extractTestItemFromWords(ocr.words);
        // 流量取试验项目表格「接受标准」列（数字 + kg/h 或 m³/h，多个用 / 连接）
        if (!flow) {
          const pf = extractFlowFromWords(ocr.words);
          if (pf.flow) {
            flow = pf.flow;
            flowUnit = pf.flowUnit;
          }
        }
        const hasItemLabel = /[试实]\s*验\s*项\s*目/.test(pageText);
        if (hasItemLabel || tableItem) {
          // 已读到表格页：拿到流量即可停止，否则多给一页（接受标准可能续到下一页）
          if (flow) break;
          tablePages += 1;
          if (tablePages > 1) break;
        }
      }
    } finally {
      await task.destroy();
    }

    if (!pagesText.length) return { ok: false, message: '未识别到文字' };
    return { ok: true, text: pagesText.join('\n\n'), testItem: tableItem, flow, flowUnit };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});
/** 将 PDF 文件（含 UNC 路径）拷贝到临时目录，返回 file:// URL 供 iframe 原生 PDF 查看器加载（避免 data URL 长度限制） */
ipcMain.handle('db:pdfData', async (_e, filePath) => {
  try {
    if (!filePath || !/\.pdf$/i.test(filePath) || !(await pathExists(filePath))) {
      return { ok: false, message: '文件不存在或不是 PDF' };
    }
    // 仅允许预览产品库 / 知识库内的归档文件
    if (!isInAnyRoot(filePath, [UNC_ROOT, KBE_ROOT])) {
      return { ok: false, message: '仅允许预览数据库目录内的归档文件' };
    }
    const st = await fsp.stat(filePath);
    if (st.size > 200 * 1024 * 1024) return { ok: false, message: '文件过大（>200MB）暂不支持预览' };

    // 拷贝到临时目录，避免 UNC 网络路径 + data URL 长度限制双重问题
    const tmpDir = path.join(app.getPath('temp'), 'ctr-pdf-preview');
    await fsp.mkdir(tmpDir, { recursive: true });
    // 临时副本只用随机名，不带原文件名，避免在 %TEMP% 暴露客户/项目/版本信息
    const safeName = crypto.randomBytes(12).toString('hex') + '.pdf';
    const tmpPath = path.join(tmpDir, safeName);
    await fsp.copyFile(filePath, tmpPath);

    // 清理临时目录中过期文件（保留最近 30 分钟内创建的）
    const now = Date.now();
    const names = await fsp.readdir(tmpDir).catch(() => []);
    await mapLimit(names, 8, async (n) => {
      const p = path.join(tmpDir, n);
      try {
        const s = await fsp.stat(p);
        if (now - s.mtimeMs > 30 * 60 * 1000) await fsp.unlink(p);
      } catch {
        /* 被占用或已删除，忽略 */
      }
    });

    const fileUrl = pathToFileURL(tmpPath).href;
    return { ok: true, fileUrl, size: st.size };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

/** 材料库写入：一条记录一个 Parquet 文件 */
ipcMain.handle('material:write', async (_e, payload) => {
  try {
    const { record, fileName, overwrite } = payload || {};
    if (!record || typeof record !== 'object') return { ok: false, message: '材料记录为空' };
    const safeName = path.basename(String(fileName || ''));
    if (!/\.parquet$/i.test(safeName)) return { ok: false, message: '材料库文件必须为 .parquet' };
    ensureDir(UNC_MATERIAL_LIB);
    const filePath = path.join(UNC_MATERIAL_LIB, safeName);
    await writeMaterialParquet(filePath, record, overwrite === true);
    return { ok: true, filePath, targetDir: UNC_MATERIAL_LIB };
  } catch (err) {
    if (err && err.code === 'EEXIST') {
      return { ok: false, exists: true, message: '同名记录已存在' };
    }
    return { ok: false, message: String((err && err.message) || err) };
  }
});

/** FMEA库写入：一条知识卡片一个 Parquet 文件（文件名即编号） */
ipcMain.handle('fmea:write', async (_e, payload) => {
  try {
    const { record, fileName, overwrite } = payload || {};
    if (!record || typeof record !== 'object') return { ok: false, message: 'FMEA 记录为空' };
    const safeName = path.basename(String(fileName || ''));
    if (!/\.parquet$/i.test(safeName)) return { ok: false, message: 'FMEA 库文件必须为 .parquet' };
    ensureDir(KBE_FMEA);
    const filePath = path.join(KBE_FMEA, safeName);
    await writeFmeaParquet(filePath, record, overwrite === true);
    return { ok: true, filePath, targetDir: KBE_FMEA };
  } catch (err) {
    if (err && err.code === 'EEXIST') {
      return { ok: false, exists: true, message: '同名 FMEA 记录已存在' };
    }
    return { ok: false, message: String((err && err.message) || err) };
  }
});

/** 按项目筛选引用过的 FMEA 记录（扫描 KBE_FMEA 下所有 Parquet，按 citations.projectId 过滤） */
ipcMain.handle('fmea:listByProject', async (_e, payload) => {
  try {
    const { projectId } = payload || {};
    if (!projectId) return { ok: true, records: [] };
    const listed = await readdirStatus(KBE_FMEA);
    if (listed.state === 'unreachable') {
      return { ok: false, records: [], message: listed.message };
    }
    const names = listed.names;
    const files = names.filter((n) => /\.parquet$/i.test(n)).map((n) => path.join(KBE_FMEA, n));
    const out = [];
    for (const fp of files) {
      try {
        const rec = await readFmeaParquet(fp);
        if (!rec) continue;
        const cites = Array.isArray(rec.citations) ? rec.citations : [];
        if (cites.some((c) => c && c.projectId === projectId)) out.push(rec);
      } catch {
        // 单个文件坏了跳过，不影响其他
      }
    }
    return { ok: true, records: out };
  } catch (err) {
    return { ok: false, records: [], message: String((err && err.message) || err) };
  }
});

/** 归档 Excel 到 UNC 数据库目录 */
ipcMain.handle('db:archive', async (_e, payload) => {
  try {
    const { base64, fileName, libType, overwrite } = payload || {};
    const targetDir = libDir(libType);
    if (!targetDir) return { ok: false, message: '未知库类型' };
    // 防目录穿越：归档文件名必须是纯文件名，不允许分隔符或 ..
    if (!fileName || typeof fileName !== 'string' || /[\\/]/.test(fileName) || fileName.includes('..')) {
      return { ok: false, message: '归档文件名不合法' };
    }
    ensureDir(targetDir);
    const filePath = path.join(targetDir, fileName);
    if (fs.existsSync(filePath) && overwrite === false) {
      return { ok: false, exists: true, message: '同名记录已存在' };
    }
    fs.writeFileSync(filePath, Buffer.from(base64, 'base64'));
    return { ok: true, filePath, targetDir };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

/** 列出某个数据库目录下的归档文件（材料库为 .parquet，兼容旧 .json，其余为 .xlsx + .pdf） */
ipcMain.handle('db:list', async (_e, payload) => {
  try {
    const { libType } = payload || {};
    const targetDir = libDir(libType);
    if (!targetDir) return { ok: false, message: '未知库类型' };
    const listed = await readdirStatus(targetDir);
    // 共享盘不可达时明确报错，避免界面把"断网"显示成"空库"
    if (listed.state === 'unreachable') {
      return { ok: false, dir: targetDir, files: [], message: listed.message };
    }
    if (listed.state === 'missing') return { ok: true, dir: targetDir, files: [] };
    const names = listed.names;
    const extRe =
      libType === 'material'
        ? /\.(parquet|json)$/i
        : libType === 'fmea'
          ? // 新格式 FM-A-A03-001-V01 与旧格式 FM-2026-001 都要能列出（与 parseFmeaFileName 对齐）
            /^(?:FM-[A-JU]-(?:[A-J]\d{2}|U|UXX|XX)-\d{3,}-V\d{2}|FM-\d{4}-\d{3,})\.parquet$/i
          : /\.(xlsx|pdf)$/i;
    const files = (
      await mapLimit(names.filter((n) => extRe.test(n)), 8, async (name) => {
        const fullPath = path.join(targetDir, name);
        try {
          const st = await fsp.stat(fullPath);
          return { name, size: st.size, mtime: st.mtime.toISOString(), fullPath };
        } catch {
          return null; // 并发删除等导致取不到元信息的条目跳过
        }
      })
    )
      .filter(Boolean)
      .sort((a, b) => b.mtime.localeCompare(a.mtime));
    return { ok: true, dir: targetDir, files };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

/** 知识经验库：按分类浏览目录（标准&规范 / 设计指南 / 经验教训 / 论文专利） */
ipcMain.handle('kbe:browse', async (_e, payload) => {
  try {
    const key = (payload && payload.category) || '';
    const targetDir = KBE_BROWSE_DIRS[key];
    if (!targetDir) return { ok: false, message: '未知分类' };
    const listed = await readdirStatus(targetDir);
    if (listed.state === 'unreachable') {
      return { ok: false, dir: targetDir, exists: true, files: [], message: listed.message };
    }
    if (listed.state === 'missing') {
      return { ok: true, dir: targetDir, exists: false, files: [], message: '目录尚未创建' };
    }
    const names = listed.names;
    const files = (
      await mapLimit(
        names.filter((n) => !n.startsWith('~$')),
        8,
        async (name) => {
          const fullPath = path.join(targetDir, name);
          try {
            const st = await fsp.stat(fullPath);
            if (!st.isFile()) return null;
            return { name, size: st.size, mtime: st.mtime.toISOString(), fullPath };
          } catch {
            return null;
          }
        },
      )
    )
      .filter(Boolean)
      .sort((a, b) => b.mtime.localeCompare(a.mtime));
    return { ok: true, dir: targetDir, exists: true, files };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

/** 知识经验库四类资料的目录与编号前缀（STD / GDL / LL / PT） */
const KBE_DOC_META = {
  standards: { dir: KBE_BROWSE_DIRS.standards, prefix: 'STD' },
  guidelines: { dir: KBE_BROWSE_DIRS.guidelines, prefix: 'GDL' },
  lessons: { dir: KBE_BROWSE_DIRS.lessons, prefix: 'LL' },
  papers: { dir: KBE_BROWSE_DIRS.papers, prefix: 'PT' },
};

function kbeDocMeta(category) {
  return KBE_DOC_META[String(category || '')] || null;
}

/** 编号：<前缀>-年份-序号，按目录内现有 JSON 递增 */
function nextKbeDocId(meta) {
  ensureDir(meta.dir);
  const year = new Date().getFullYear();
  const re = new RegExp(`^${meta.prefix}-${year}-(\\d{3,})\\.json$`, 'i');
  let max = 0;
  for (const n of fs.readdirSync(meta.dir)) {
    const m = n.match(re);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${meta.prefix}-${year}-${String(max + 1).padStart(3, '0')}`;
}

/** 分类专属字段统一转成「字符串 → 字符串」，避免写入非预期结构 */
function sanitizeExtras(extras) {
  const out = {};
  if (!extras || typeof extras !== 'object') return out;
  for (const [k, v] of Object.entries(extras)) {
    out[String(k)] = String(v == null ? '' : v).trim();
  }
  return out;
}

/** 知识经验库资料导入：PPT / Word / PDF 统一转 PDF，并写入同名元数据 JSON */
ipcMain.handle('kbe:docImport', async (_e, payload) => {
  let pdfPath = '';
  try {
    // 标准版：知识经验库只读，不允许导入原始资料
    if (IS_STANDARD) return { ok: false, message: '标准版为只读浏览，不允许导入知识经验库资料' };
    const { category, srcPath, title, author, publishedAt, docCategory, extras, createdBy, createdByDisplay } =
      payload || {};
    const meta = kbeDocMeta(category);
    if (!meta) return { ok: false, message: '未知分类' };
    const src = String(srcPath || '');
    if (!src || !fs.existsSync(src)) return { ok: false, message: '文件不存在或无法访问' };
    const titleText = String(title || '').trim();
    if (!titleText) return { ok: false, message: '资料名不能为空' };
    ensureDir(meta.dir);
    const id = nextKbeDocId(meta);
    const pdfName = `${id}.pdf`;
    pdfPath = path.join(meta.dir, pdfName);

    const conv = await convertToPdf(src, pdfPath);
    if (!conv.ok) return { ok: false, message: conv.message || '转换失败' };

    const record = {
      schema: 'ctr-kbe-doc-v1',
      id,
      category: String(category),
      title: titleText,
      author: String(author || '').trim(),
      publishedAt: String(publishedAt || '').trim(),
      docCategory: String(docCategory || '').trim(),
      extras: sanitizeExtras(extras),
      sourceName: path.basename(src),
      sourceFormat: path.extname(src).toLowerCase().slice(1),
      pdfName,
      createdAt: new Date().toISOString(),
      createdBy: String(createdBy || ''),
      createdByDisplay: String(createdByDisplay || ''),
    };
    fs.writeFileSync(path.join(meta.dir, `${id}.json`), JSON.stringify(record, null, 2), 'utf8');
    return { ok: true, record, pdfPath, dir: meta.dir };
  } catch (err) {
    try {
      if (pdfPath && fs.existsSync(pdfPath)) fs.unlinkSync(pdfPath);
    } catch {}
    return { ok: false, message: String((err && err.message) || err) };
  }
});

/** 知识经验库资料列表：读取该分类目录下的 JSON，并补 PDF 路径 */
ipcMain.handle('kbe:docList', async (_e, payload) => {
  try {
    const meta = kbeDocMeta((payload || {}).category);
    if (!meta) return { ok: false, message: '未知分类' };
    if (!fs.existsSync(meta.dir)) return { ok: true, dir: kbeDisplayDir(meta.dir), exists: false, records: [] };
    const re = new RegExp(`^${meta.prefix}-\\d{4}-\\d{3,}\\.json$`, 'i');
    const records = [];
    for (const n of fs.readdirSync(meta.dir)) {
      if (!re.test(n)) continue;
      try {
        const rec = JSON.parse(fs.readFileSync(path.join(meta.dir, n), 'utf8'));
        if (!rec || !rec.id) continue;
        const pdfPath = path.join(meta.dir, rec.pdfName || `${rec.id}.pdf`);
        records.push({ ...rec, pdfPath, pdfExists: fs.existsSync(pdfPath) });
      } catch {}
    }
    records.sort(
      (a, b) =>
        String(b.publishedAt || '').localeCompare(String(a.publishedAt || '')) ||
        String(b.id).localeCompare(String(a.id)),
    );
    return { ok: true, dir: kbeDisplayDir(meta.dir), exists: true, records };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

/** 知识经验库资料删除：连同归档 PDF 一并移除 */
ipcMain.handle('kbe:docDelete', async (_e, payload) => {
  try {
    // 标准版：知识经验库只读，不允许删除原始资料
    if (IS_STANDARD) return { ok: false, message: '标准版为只读浏览，不允许删除知识经验库资料' };
    const { category, id } = payload || {};
    const meta = kbeDocMeta(category);
    if (!meta) return { ok: false, message: '未知分类' };
    if (!id) return { ok: false, message: '缺少记录编号' };
    const file = path.join(meta.dir, `${id}.json`);
    if (!fs.existsSync(file)) return { ok: false, message: `找不到记录 ${id}` };
    const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
    const pdfPath = path.join(meta.dir, rec.pdfName || `${rec.id}.pdf`);
    fs.unlinkSync(file);
    if (fs.existsSync(pdfPath)) {
      try { fs.unlinkSync(pdfPath); } catch {}
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

/** 知识经验库资料元数据更新：补录标准号、发布机构、状态等分类专属字段 */
ipcMain.handle('kbe:docUpdate', async (_e, payload) => {
  try {
    // 标准版：知识经验库只读，不允许修改原始资料元数据
    if (IS_STANDARD) return { ok: false, message: '标准版为只读浏览，不允许修改知识经验库资料' };
    const { category, id, title, author, publishedAt, docCategory, extras } = payload || {};
    const meta = kbeDocMeta(category);
    if (!meta) return { ok: false, message: '未知分类' };
    if (!id) return { ok: false, message: '缺少记录编号' };
    const file = path.join(meta.dir, `${id}.json`);
    if (!fs.existsSync(file)) return { ok: false, message: `找不到记录 ${id}` };
    const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (title !== undefined) {
      const t = String(title).trim();
      if (!t) return { ok: false, message: '资料名不能为空' };
      rec.title = t;
    }
    if (author !== undefined) rec.author = String(author).trim();
    if (publishedAt !== undefined) rec.publishedAt = String(publishedAt).trim();
    if (docCategory !== undefined) rec.docCategory = String(docCategory).trim();
    if (extras !== undefined) rec.extras = sanitizeExtras(extras);
    rec.updatedAt = new Date().toISOString();
    fs.writeFileSync(file, JSON.stringify(rec, null, 2), 'utf8');
    return { ok: true, record: rec };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

/** 知识经验库资料引用：把「某项目引用了这份资料」写进记录的 citations（与 FMEA 库同构） */
ipcMain.handle('kbe:docCite', async (_e, payload) => {
  try {
    const { category, id, citation } = payload || {};
    const meta = kbeDocMeta(category);
    if (!meta) return { ok: false, message: '未知分类' };
    if (!id) return { ok: false, message: '缺少记录编号' };
    const c = citation || {};
    if (!c.projectId || !c.projectName) return { ok: false, message: '引用信息缺少项目' };
    const file = path.join(meta.dir, `${id}.json`);
    if (!fs.existsSync(file)) return { ok: false, message: `找不到记录 ${id}` };
    const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
    const rest = (Array.isArray(rec.citations) ? rec.citations : []).filter(
      (x) => String(x && x.projectId) !== String(c.projectId),
    );
    rest.push({
      projectId: String(c.projectId),
      projectName: String(c.projectName),
      username: String(c.username || ''),
      displayName: String(c.displayName || ''),
      at: String(c.at || new Date().toISOString()),
      note: String(c.note || '').trim().slice(0, 200),
    });
    rec.citations = rest;
    rec.updatedAt = new Date().toISOString();
    fs.writeFileSync(file, JSON.stringify(rec, null, 2), 'utf8');
    return { ok: true, record: rec };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

/** 知识经验库：列出被某项目引用过的全部资料（扫四个分类，导出计算书时用） */
ipcMain.handle('kbe:listByProject', async (_e, payload) => {
  try {
    const projectId = String((payload || {}).projectId || '');
    if (!projectId) return { ok: false, message: '缺少项目 id' };
    const records = [];
    for (const cat of Object.keys(KBE_DOC_META)) {
      const meta = KBE_DOC_META[cat];
      const listed = await readdirStatus(meta.dir);
      if (listed.state === 'unreachable') {
        return { ok: false, records: [], message: listed.message };
      }
      if (listed.state === 'missing') continue;
      const names = listed.names;
      const re = new RegExp(`^${meta.prefix}-\\d{4}-\\d{3,}\\.json$`, 'i');
      for (const n of names) {
        if (!re.test(n)) continue;
        try {
          const rec = JSON.parse(await fsp.readFile(path.join(meta.dir, n), 'utf8'));
          if (!rec || !rec.id) continue;
          const cited = (Array.isArray(rec.citations) ? rec.citations : []).some(
            (x) => String(x && x.projectId) === projectId,
          );
          if (cited) records.push({ ...rec, category: cat, pdfName: rec.pdfName || `${rec.id}.pdf` });
        } catch {}
      }
    }
    return { ok: true, records };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

/** 读取 xlsx 归档文件，返回 sheet 行，供可信资产匹配使用 */
ipcMain.handle('db:read', async (_e, payload) => {
  try {
    const { fullPath } = payload || {};
    if (!fullPath || !fs.existsSync(fullPath)) return { ok: false, message: '文件不存在' };
    // 仅允许读取产品库 / 知识库内的归档文件，避免渲染层被利用读取任意本地文件
    if (!isInAnyRoot(fullPath, [UNC_ROOT, KBE_ROOT])) {
      return { ok: false, message: '仅允许读取数据库目录内的归档文件' };
    }
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(fullPath);
    const ws = wb.worksheets[0];
    const rows = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      rows.push(row.values.slice(1)); // 第 0 项是 undefined
    });
    return { ok: true, rows, sheetCount: wb.worksheets.length };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

/** 读取归档：材料库 Parquet 转为 JSON 文本返回，其余读取文本文件 */
ipcMain.handle('db:readText', async (_e, payload) => {
  try {
    const { fullPath } = payload || {};
    if (!fullPath || !fs.existsSync(fullPath)) return { ok: false, message: '文件不存在' };
    const allowedRoots = [UNC_CALC_LIB, UNC_TEST_LIB, UNC_TRUSTED, UNC_CAE_LIB, UNC_MATERIAL_LIB, KBE_THEORY, KBE_DESIGN, KBE_FMEA];
    if (!isInAnyRoot(fullPath, allowedRoots)) return { ok: false, message: '仅允许读取数据库目录内的归档文件' };
    if (/\.parquet$/i.test(fullPath)) {
      // FMEA 库与材料库共用 Parquet 扩展名，按所在目录选择对应的读取器
      const record =
        path.resolve(fullPath).toLowerCase().startsWith(path.resolve(KBE_FMEA).toLowerCase())
          ? await readFmeaParquet(fullPath)
          : await readMaterialParquet(fullPath);
      if (!record) return { ok: false, message: 'Parquet 记录为空或格式不正确' };
      return { ok: true, text: JSON.stringify(record) };
    }
    if (!/\.(json|csv|txt)$/i.test(fullPath)) return { ok: false, message: '仅支持文本类归档文件' };
    return { ok: true, text: await fsp.readFile(fullPath, 'utf8') };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

/** 删除归档文件（仅限已知库目录内的文件，防止越权删除） */
ipcMain.handle('db:delete', async (_e, payload) => {
  try {
    // 标准版：服务器归档只读，不允许删除
    if (IS_STANDARD) return { ok: false, message: '标准版为只读浏览，不允许删除归档文件' };
    const { fullPath } = payload || {};
    if (!fullPath || !fs.existsSync(fullPath)) return { ok: false, message: '文件不存在' };
    const allowedRoots = [UNC_CALC_LIB, UNC_TEST_LIB, UNC_TRUSTED, UNC_CAE_LIB, UNC_MATERIAL_LIB, KBE_THEORY, KBE_DESIGN, KBE_FMEA];
    if (!isInAnyRoot(fullPath, allowedRoots)) return { ok: false, message: '仅允许删除数据库目录内的归档文件' };
    fs.unlinkSync(fullPath);
    return { ok: true };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

/** 重命名归档文件（编辑元数据 = 按归档规则改文件名，同目录移动） */
ipcMain.handle('db:rename', async (_e, payload) => {
  try {
    // 标准版：服务器归档只读，不允许重命名（编辑元数据）
    if (IS_STANDARD) return { ok: false, message: '标准版为只读浏览，不允许编辑归档文件' };
    const { fullPath, newName } = payload || {};
    if (!fullPath || !fs.existsSync(fullPath)) return { ok: false, message: '文件不存在' };
    if (!newName || typeof newName !== 'string') return { ok: false, message: '新文件名不能为空' };
    // 防目录穿越：新名必须是纯文件名，且不含 ..
    if (/[\\/]/.test(newName) || newName.includes('..')) {
      return { ok: false, message: '新文件名不能包含路径分隔符' };
    }
    const allowedRoots = [UNC_CALC_LIB, UNC_TEST_LIB, UNC_TRUSTED, UNC_CAE_LIB, UNC_MATERIAL_LIB, KBE_THEORY, KBE_DESIGN, KBE_FMEA];
    if (!isInAnyRoot(fullPath, allowedRoots)) return { ok: false, message: '仅允许重命名数据库目录内的归档文件' };
    const dst = path.join(path.dirname(fullPath), newName);
    if (!isInAnyRoot(dst, allowedRoots)) return { ok: false, message: '目标路径越界' };
    if (dst === fullPath) return { ok: true, fullPath, name: path.basename(fullPath) };
    if (fs.existsSync(dst)) return { ok: false, message: `同名文件已存在：${newName}` };
    fs.renameSync(fullPath, dst);
    return { ok: true, fullPath: dst, name: newName };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

/** 数据库连通性自检（UNC 根 + 知识库根） */
ipcMain.handle('db:ping', async () => {
  // 异步探测（含 3 秒超时）替代同步 existsSync：共享盘离线时不会卡住主进程
  const [productOk, kbeOk] = await Promise.all([
    probeShare(shareRootOf(UNC_ROOT)),
    probeShare(shareRootOf(KBE_ROOT)),
  ]);
  return {
    reachable: productOk || kbeOk,
    root: UNC_ROOT,
    calc: UNC_CALC_LIB,
    test: UNC_TEST_LIB,
    trusted: UNC_TRUSTED,
    cae: UNC_CAE_LIB,
    material: UNC_MATERIAL_LIB,
    kbeRoot: KBE_ROOT,
    kbeTheory: KBE_THEORY,
    kbeDesign: KBE_DESIGN,
    kbeFmea: KBE_FMEA,
    kbeTraining: KBE_TRAINING,
  };
});

/** 用系统默认程序打开文件（支持本地与 UNC 路径） */
ipcMain.handle('app:openPath', async (_e, filePath) => {
  try {
    if (!filePath || !fs.existsSync(filePath)) return { ok: false, message: '文件不存在或无法访问' };
    // 仅允许打开产品库 / 材料库 / 知识库 / 用户数据目录内的文件或文件夹
    if (!isInAnyRoot(filePath, [UNC_ROOT, UNC_MATERIAL_LIB, KBE_ROOT, app.getPath('userData')])) {
      return { ok: false, message: '仅允许打开数据库目录内的文件或文件夹' };
    }
    // 标准版：禁止把文件交给外部程序打开。外部程序（Acrobat / WPS / 浏览器）自带「另存为」，
    // 且不受本软件的内容保护约束，一旦交给它就无法再阻止保存与截图，因此只允许打开文件夹。
    if (IS_STANDARD) {
      let stat = null;
      try {
        stat = fs.statSync(filePath);
      } catch {
        stat = null;
      }
      if (!stat || stat.isFile()) {
        return {
          ok: false,
          blocked: true,
          message: '标准版禁止用外部程序打开文件，请在软件内预览（预览已禁止截屏）',
        };
      }
    }
    const errMsg = await shell.openPath(filePath);
    if (errMsg) return { ok: false, message: errMsg };
    return { ok: true };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

/** CAE 报告：PPT/PPTX 转换用的临时目录 */
const PPT_TEMP_DIR = path.join(os.tmpdir(), 'ctr-cae-ppt');

function pptTempDir() {
  ensureDir(PPT_TEMP_DIR);
  return PPT_TEMP_DIR;
}

/** 生成并执行临时 PowerShell 脚本（UTF-8 BOM，兼容中文路径） */
function runPowerShell(script, timeout = 180000) {
  return new Promise((resolve) => {
    const file = path.join(os.tmpdir(), `ctr-ppt-${Date.now()}-${Math.random().toString(36).slice(2)}.ps1`);
    try {
      fs.writeFileSync(file, '\ufeff' + script, 'utf8');
    } catch (err) {
      resolve({ ok: false, message: String((err && err.message) || err) });
      return;
    }
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file],
      { timeout, windowsHide: true },
      (err, stdout, stderr) => {
        try {
          fs.unlinkSync(file);
        } catch {}
        resolve({
          ok: !err,
          message: err ? `${String((err && err.message) || err)} ${stderr || ''}`.trim() : '',
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
        });
      },
    );
  });
}

/** 查找 LibreOffice（未安装时返回空串，避免直接抛错） */
function findSoffice() {
  const candidates = [
    'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
    'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe',
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return '';
}

function convertWithLibreOffice(src, outDir) {
  return new Promise((resolve) => {
    const soffice = findSoffice();
    if (!soffice) {
      resolve({ ok: false, message: '未安装 LibreOffice' });
      return;
    }
    execFile(
      soffice,
      ['--headless', '--norestore', '--convert-to', 'pdf', '--outdir', outDir, src],
      { timeout: 180000, windowsHide: true },
      (err, stdout, stderr) =>
        resolve({
          ok: !err,
          message: err ? `${String((err && err.message) || err)} ${stderr || ''}`.trim() : '',
        }),
    );
  });
}

/**
 * CAE 报告导入：把 PPT / PPTX 转成文字版 PDF。
 * 优先使用本机 PowerPoint（WPS 演示兜底）的 COM 自动化，其次 LibreOffice 无头模式；
 * 转换后的 PDF 返回临时路径与 base64，由渲染进程解析元信息、清理临时文件。
 */
ipcMain.handle('ppt:toPdf', async (_e, filePath) => {
  try {
    const src = String(filePath || '');
    if (!src || !fs.existsSync(src)) return { ok: false, message: '文件不存在或无法访问' };
    if (!/\.(pptx?|ppsx?)$/i.test(src)) return { ok: false, message: '仅支持 PPT / PPTX 文件' };

    const dir = pptTempDir();
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const dst = path.join(dir, `cae-${stamp}.pdf`);

    // 1) Office / WPS COM 自动化（ppSaveAsPDF = 32）
    const script = `
$ErrorActionPreference = 'Stop'
$src = '${src.replace(/'/g, "''")}'
$dst = '${dst.replace(/'/g, "''")}'
$ok = $false
foreach ($id in @('PowerPoint.Application','KWPP.Application')) {
  $app = $null
  $pres = $null
  try {
    $app = New-Object -ComObject $id
    $pres = $app.Presentations.Open($src, -1, 0, 0)
    $pres.SaveAs($dst, 32)
    $pres.Close()
    $app.Quit()
    $ok = $true
    break
  } catch {
    if ($pres) { try { $pres.Close() } catch {} }
    if ($app) { try { $app.Quit() } catch {} }
  }
}
if ($ok) { Write-Output 'OK' } else { Write-Output 'ERR'; exit 1 }
`;
    await runPowerShell(script);

    // 2) LibreOffice 兜底
    if (!fs.existsSync(dst) || fs.statSync(dst).size === 0) {
      const loDir = path.join(dir, `lo-${stamp}`);
      ensureDir(loDir);
      await convertWithLibreOffice(src, loDir);
      const produced = fs.existsSync(loDir)
        ? fs.readdirSync(loDir).find((f) => /\.pdf$/i.test(f))
        : null;
      if (produced) {
        try {
          fs.renameSync(path.join(loDir, produced), dst);
        } catch {}
      }
      try {
        fs.rmSync(loDir, { recursive: true, force: true });
      } catch {}
    }

    if (!fs.existsSync(dst) || fs.statSync(dst).size === 0) {
      return {
        ok: false,
        message: 'PPT 转 PDF 失败：未检测到可用的 PowerPoint / WPS / LibreOffice，请安装其中之一后重试',
      };
    }

    return { ok: true, pdfPath: dst, pdfBase64: fs.readFileSync(dst).toString('base64') };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

/** 清理 PPT 转换产生的临时 PDF（仅允许临时目录内的文件） */
ipcMain.handle('ppt:cleanup', (_e, pdfPath) => {
  try {
    const p = path.normalize(String(pdfPath || ''));
    const root = path.normalize(PPT_TEMP_DIR + path.sep);
    if (!p.startsWith(root)) return { ok: false, message: '仅允许清理临时目录内的文件' };
    if (fs.existsSync(p)) fs.unlinkSync(p);
    return { ok: true };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

/** 培训资料转 PDF 的 COM 脚本：按文件类型调用 Word / PowerPoint / Excel（含 WPS） */
function officePdfScript(kind, src, dst) {
  const q = (s) => String(s).replace(/'/g, "''");
  const head = `
$ErrorActionPreference = 'Stop'
$src = '${q(src)}'
$dst = '${q(dst)}'
$ok = $false
`;
  if (kind === 'word') {
    return `${head}
foreach ($id in @('Word.Application','KWPS.Application')) {
  $app = $null
  $doc = $null
  try {
    $app = New-Object -ComObject $id
    try { $app.Visible = $false } catch {}
    $doc = $app.Documents.Open($src, $false, $true)
    $doc.SaveAs($dst, 17)
    $doc.Close(0)
    $app.Quit()
    $ok = $true
    break
  } catch {
    if ($doc) { try { $doc.Close(0) } catch {} }
    if ($app) { try { $app.Quit() } catch {} }
  }
}
if ($ok) { Write-Output 'OK' } else { Write-Output 'ERR'; exit 1 }
`;
  }
  if (kind === 'excel') {
    return `${head}
foreach ($id in @('Excel.Application','KET.Application')) {
  $app = $null
  $wb = $null
  try {
    $app = New-Object -ComObject $id
    try { $app.Visible = $false } catch {}
    $wb = $app.Workbooks.Open($src, 0, $true)
    $wb.ExportAsFixedFormat(0, $dst)
    $wb.Close($false)
    $app.Quit()
    $ok = $true
    break
  } catch {
    if ($wb) { try { $wb.Close($false) } catch {} }
    if ($app) { try { $app.Quit() } catch {} }
  }
}
if ($ok) { Write-Output 'OK' } else { Write-Output 'ERR'; exit 1 }
`;
  }
  // 演示文稿
  return `${head}
foreach ($id in @('PowerPoint.Application','KWPP.Application')) {
  $app = $null
  $pres = $null
  try {
    $app = New-Object -ComObject $id
    $pres = $app.Presentations.Open($src, -1, 0, 0)
    $pres.SaveAs($dst, 32)
    $pres.Close()
    $app.Quit()
    $ok = $true
    break
  } catch {
    if ($pres) { try { $pres.Close() } catch {} }
    if ($app) { try { $app.Quit() } catch {} }
  }
}
if ($ok) { Write-Output 'OK' } else { Write-Output 'ERR'; exit 1 }
`;
}

/** 把 Office 文档转为 PDF：PDF 直接拷贝，其余先走 Office/WPS COM，再用 LibreOffice 兜底 */
async function convertToPdf(src, dst) {
  const ext = path.extname(src).toLowerCase().slice(1);
  if (ext === 'pdf') {
    fs.copyFileSync(src, dst);
    return { ok: true };
  }
  const kind =
    ['doc', 'docx', 'rtf'].includes(ext)
      ? 'word'
      : ['ppt', 'pptx', 'pps', 'ppsx'].includes(ext)
        ? 'ppt'
        : ['xls', 'xlsx', 'xlsm'].includes(ext)
          ? 'excel'
          : '';
  if (!kind) return { ok: false, message: `不支持的文件格式：.${ext}` };

  await runPowerShell(officePdfScript(kind, src, dst));

  if (!fs.existsSync(dst) || fs.statSync(dst).size === 0) {
    const loDir = path.join(pptTempDir(), `training-lo-${Date.now()}`);
    ensureDir(loDir);
    await convertWithLibreOffice(src, loDir);
    const produced = fs.existsSync(loDir) ? fs.readdirSync(loDir).find((f) => /\.pdf$/i.test(f)) : null;
    if (produced) {
      try {
        fs.renameSync(path.join(loDir, produced), dst);
      } catch {}
    }
    try {
      fs.rmSync(loDir, { recursive: true, force: true });
    } catch {}
  }

  if (!fs.existsSync(dst) || fs.statSync(dst).size === 0) {
    return {
      ok: false,
      message: '资料转 PDF 失败：未检测到可用的 Word / PowerPoint / Excel / WPS / LibreOffice',
    };
  }
  return { ok: true };
}

/** 读取 PDF 前几页文字（与 test:pdfText 同一套 pdfjs 加载方式） */
async function pdfTextPages(filePath, maxPages = 2) {
  const pdfjsFile = app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', 'pdfjs-dist', 'legacy', 'build', 'pdf.mjs')
    : require.resolve('pdfjs-dist/legacy/build/pdf.mjs');
  const { getDocument } = await import(pathToFileURL(pdfjsFile).href);
  const data = new Uint8Array(fs.readFileSync(filePath));
  const task = getDocument({
    data,
    useSystemFonts: true,
    isEvalSupported: false,
    useWorkerFetch: false,
    disableFontFace: true,
  });
  try {
    const doc = await task.promise;
    const pages = Math.min(doc.numPages || 1, maxPages);
    const parts = [];
    for (let p = 1; p <= pages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      parts.push(pdfLinesFromItems(content.items));
    }
    return parts.join('\n');
  } finally {
    await task.destroy();
  }
}

function decodeXmlText(s) {
  return String(s)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_m, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCharCode(parseInt(h, 16)));
}

/** DOCX 封面文字：直接解析正文（无需安装 Office） */
async function docxCoverText(file) {
  const mammoth = require('mammoth');
  const res = await mammoth.extractRawText({ path: file });
  return String((res && res.value) || '');
}

/** PPTX 封面文字：读取前 3 页幻灯片的文本框 */
async function pptxCoverText(file) {
  const JSZip = require('jszip');
  const zip = await JSZip.loadAsync(fs.readFileSync(file));
  const slides = Object.keys(zip.files)
    .map((name) => ({ name, m: name.match(/^ppt\/slides\/slide(\d+)\.xml$/i) }))
    .filter((x) => x.m && !zip.files[x.name].dir)
    .sort((a, b) => Number(a.m[1]) - Number(b.m[1]))
    .slice(0, 3);
  const out = [];
  for (const s of slides) {
    const xml = await zip.file(s.name).async('string');
    const texts = [];
    for (const m of xml.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)) texts.push(decodeXmlText(m[1]));
    out.push(texts.join('\n'));
  }
  return out.join('\n');
}

/** XLSX / XLS 封面文字：读取第一个工作表前 20 行 */
function xlsxCoverText(file) {
  const XLSX = require('xlsx');
  const wb = XLSX.readFile(file);
  const name = wb.SheetNames[0];
  const sheet = name ? wb.Sheets[name] : null;
  if (!sheet) return '';
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '' });
  return rows
    .slice(0, 20)
    .map((row) => row.map((cell) => String(cell == null ? '' : cell)).join(' '))
    .join('\n');
}

/**
 * 培训资料封面文字提取（用于自动识别培训人与培训时间）。
 * 新格式直接解析，旧版二进制 Office 先转 PDF 再读前两页；取不到文字时返回空串，由界面沿用文件名识别结果。
 */
async function trainingCoverText(src) {
  const ext = path.extname(src).toLowerCase();
  if (ext === '.pdf') return pdfTextPages(src, 2);
  if (ext === '.docx') return docxCoverText(src);
  if (ext === '.pptx' || ext === '.ppsx') return pptxCoverText(src);
  if (ext === '.xlsx' || ext === '.xlsm' || ext === '.xls') return xlsxCoverText(src);
  if (ext === '.doc' || ext === '.rtf' || ext === '.ppt' || ext === '.pps') {
    const dir = path.join(os.tmpdir(), 'ctr-training-cover');
    ensureDir(dir);
    const dst = path.join(dir, `cover-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.pdf`);
    try {
      const conv = await convertToPdf(src, dst);
      if (!conv.ok) return '';
      return await pdfTextPages(dst, 2);
    } finally {
      try {
        if (fs.existsSync(dst)) fs.unlinkSync(dst);
      } catch {}
    }
  }
  return '';
}

/** 培训资料封面文字：返回原始文本，由渲染进程解析培训人与培训时间 */
ipcMain.handle('training:extractCover', async (_e, filePath) => {
  try {
    const src = String(filePath || '');
    if (!src || !fs.existsSync(src)) return { ok: false, message: '文件不存在或无法访问' };
    const text = String((await trainingCoverText(src)) || '').replace(/\r/g, '');
    return { ok: true, text: text.slice(0, 6000) };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

/** 培训资料编号：TR-年份-序号，按现有 JSON 记录递增 */
function nextTrainingId() {
  ensureDir(KBE_TRAINING);
  const year = new Date().getFullYear();
  const re = new RegExp(`^TR-${year}-(\\d{3,})\\.json$`, 'i');
  let max = 0;
  for (const n of fs.readdirSync(KBE_TRAINING)) {
    const m = n.match(re);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `TR-${year}-${String(max + 1).padStart(3, '0')}`;
}

/** 培训资料导入：转 PDF、写元数据 JSON，一条资料 = 一个 PDF + 一个 JSON */
ipcMain.handle('training:import', async (_e, payload) => {
  let pdfPath = '';
  try {
    const { srcPath, title, trainer, trainedAt, category, createdBy, createdByDisplay } = payload || {};
    const src = String(srcPath || '');
    if (!src || !fs.existsSync(src)) return { ok: false, message: '培训资料不存在或无法访问' };
    const titleText = String(title || '').trim();
    if (!titleText) return { ok: false, message: '培训资料名不能为空' };
    ensureDir(KBE_TRAINING);
    const id = nextTrainingId();
    const pdfName = `${id}.pdf`;
    pdfPath = path.join(KBE_TRAINING, pdfName);

    const conv = await convertToPdf(src, pdfPath);
    if (!conv.ok) return { ok: false, message: conv.message || '转换失败' };

    const record = {
      schema: 'ctr-training-v1',
      id,
      title: titleText,
      trainer: String(trainer || '').trim(),
      trainedAt: String(trainedAt || '').trim(),
      category: String(category || '').trim(),
      sourceName: path.basename(src),
      sourceFormat: path.extname(src).toLowerCase().slice(1),
      pdfName,
      createdAt: new Date().toISOString(),
      createdBy: String(createdBy || ''),
      createdByDisplay: String(createdByDisplay || ''),
    };
    fs.writeFileSync(path.join(KBE_TRAINING, `${id}.json`), JSON.stringify(record, null, 2), 'utf8');
    return { ok: true, record, pdfPath, dir: KBE_TRAINING };
  } catch (err) {
    try {
      if (pdfPath && fs.existsSync(pdfPath)) fs.unlinkSync(pdfPath);
    } catch {}
    return { ok: false, message: String((err && err.message) || err) };
  }
});

/** 培训资料列表：读取目录内 TR-*.json，并补上 PDF 路径 */
ipcMain.handle('training:list', async () => {
  try {
    if (!fs.existsSync(KBE_TRAINING)) return { ok: true, dir: KBE_TRAINING, records: [] };
    const records = [];
    for (const n of fs.readdirSync(KBE_TRAINING)) {
      if (!/^TR-\d{4}-\d{3,}\.json$/i.test(n)) continue;
      try {
        const rec = JSON.parse(fs.readFileSync(path.join(KBE_TRAINING, n), 'utf8'));
        if (!rec || !rec.id) continue;
        const pdfPath = path.join(KBE_TRAINING, rec.pdfName || `${rec.id}.pdf`);
        records.push({ ...rec, pdfPath, pdfExists: fs.existsSync(pdfPath) });
      } catch {}
    }
    records.sort(
      (a, b) => String(b.trainedAt || '').localeCompare(String(a.trainedAt || '')) || String(b.id).localeCompare(String(a.id)),
    );
    return { ok: true, dir: KBE_TRAINING, records };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

ipcMain.handle('training:update', async (_e, payload) => {
  try {
    const { id, title, trainer, trainedAt, category } = payload || {};
    if (!id) return { ok: false, message: '缺少记录编号' };
    const file = path.join(KBE_TRAINING, `${id}.json`);
    if (!fs.existsSync(file)) return { ok: false, message: `找不到记录 ${id}` };
    const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
    rec.title = String(title ?? rec.title ?? '').trim();
    rec.trainer = String(trainer ?? rec.trainer ?? '').trim();
    rec.trainedAt = String(trainedAt ?? rec.trainedAt ?? '').trim();
    rec.category = String(category ?? rec.category ?? '').trim();
    rec.updatedAt = new Date().toISOString();
    fs.writeFileSync(file, JSON.stringify(rec, null, 2), 'utf8');
    const pdfPath = path.join(KBE_TRAINING, rec.pdfName || `${rec.id}.pdf`);
    return { ok: true, record: { ...rec, pdfPath, pdfExists: fs.existsSync(pdfPath) } };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

ipcMain.handle('training:delete', async (_e, payload) => {
  try {
    const { id } = payload || {};
    if (!id) return { ok: false, message: '缺少记录编号' };
    const file = path.join(KBE_TRAINING, `${id}.json`);
    if (!fs.existsSync(file)) return { ok: false, message: `找不到记录 ${id}` };
    const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
    const pdfPath = path.join(KBE_TRAINING, rec.pdfName || `${rec.id}.pdf`);
    const thumbPath = path.join(KBE_TRAINING, `${rec.id}.png`);
    fs.unlinkSync(file);
    if (fs.existsSync(pdfPath)) {
      try { fs.unlinkSync(pdfPath); } catch {}
    }
    if (fs.existsSync(thumbPath)) {
      try { fs.unlinkSync(thumbPath); } catch {}
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

/** 知识理论编号：TH-年份-序号，按现有 JSON 记录递增 */
function nextTheoryId() {
  ensureDir(KBE_THEORY);
  const year = new Date().getFullYear();
  const re = new RegExp(`^TH-${year}-(\\d{3,})\\.json$`, 'i');
  let max = 0;
  for (const n of fs.readdirSync(KBE_THEORY)) {
    const m = n.match(re);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `TH-${year}-${String(max + 1).padStart(3, '0')}`;
}

/** 知识理论导入：PPT / Word / PDF 统一转为 PDF，并写入同名元数据 JSON */
ipcMain.handle('theory:import', async (_e, payload) => {
  let pdfPath = '';
  try {
    const { srcPath, title, author, publishedAt, category, createdBy, createdByDisplay } = payload || {};
    const src = String(srcPath || '');
    if (!src || !fs.existsSync(src)) return { ok: false, message: '文件不存在或无法访问' };
    const titleText = String(title || '').trim();
    if (!titleText) return { ok: false, message: '资料名不能为空' };
    const authorText = String(author || '').trim();
    if (!authorText) return { ok: false, message: '作者不能为空' };
    ensureDir(KBE_THEORY);
    const id = nextTheoryId();
    const pdfName = `${id}.pdf`;
    pdfPath = path.join(KBE_THEORY, pdfName);

    const conv = await convertToPdf(src, pdfPath);
    if (!conv.ok) return { ok: false, message: conv.message || '转换失败' };

    const record = {
      schema: 'ctr-theory-v1',
      id,
      title: titleText,
      author: authorText,
      publishedAt: String(publishedAt || '').trim(),
      category: String(category || '').trim(),
      sourceName: path.basename(src),
      sourceFormat: path.extname(src).toLowerCase().slice(1),
      pdfName,
      createdAt: new Date().toISOString(),
      createdBy: String(createdBy || ''),
      createdByDisplay: String(createdByDisplay || ''),
    };
    fs.writeFileSync(path.join(KBE_THEORY, `${id}.json`), JSON.stringify(record, null, 2), 'utf8');
    return { ok: true, record, pdfPath, dir: KBE_THEORY };
  } catch (err) {
    try {
      if (pdfPath && fs.existsSync(pdfPath)) fs.unlinkSync(pdfPath);
    } catch {}
    return { ok: false, message: String((err && err.message) || err) };
  }
});

/** 知识理论列表：读取目录内 TH-*.json，并补上 PDF 路径 */
ipcMain.handle('theory:list', async () => {
  try {
    if (!fs.existsSync(KBE_THEORY)) return { ok: true, dir: KBE_THEORY, records: [] };
    const records = [];
    for (const n of fs.readdirSync(KBE_THEORY)) {
      if (!/^TH-\d{4}-\d{3,}\.json$/i.test(n)) continue;
      try {
        const rec = JSON.parse(fs.readFileSync(path.join(KBE_THEORY, n), 'utf8'));
        if (!rec || !rec.id) continue;
        const pdfPath = path.join(KBE_THEORY, rec.pdfName || `${rec.id}.pdf`);
        records.push({ ...rec, pdfPath, pdfExists: fs.existsSync(pdfPath) });
      } catch {}
    }
    records.sort(
      (a, b) => String(b.publishedAt || '').localeCompare(String(a.publishedAt || '')) || String(b.id).localeCompare(String(a.id)),
    );
    return { ok: true, dir: KBE_THEORY, records };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

ipcMain.handle('theory:update', async (_e, payload) => {
  try {
    const { id, title, author, publishedAt, category } = payload || {};
    if (!id) return { ok: false, message: '缺少记录编号' };
    const file = path.join(KBE_THEORY, `${id}.json`);
    if (!fs.existsSync(file)) return { ok: false, message: `找不到记录 ${id}` };
    const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
    const titleText = String(title ?? rec.title ?? '').trim();
    if (!titleText) return { ok: false, message: '资料名不能为空' };
    const authorText = String(author ?? rec.author ?? '').trim();
    if (!authorText) return { ok: false, message: '作者不能为空' };
    rec.title = titleText;
    rec.author = authorText;
    rec.publishedAt = String(publishedAt ?? rec.publishedAt ?? '').trim();
    rec.category = String(category ?? rec.category ?? '').trim();
    rec.updatedAt = new Date().toISOString();
    fs.writeFileSync(file, JSON.stringify(rec, null, 2), 'utf8');
    const pdfPath = path.join(KBE_THEORY, rec.pdfName || `${rec.id}.pdf`);
    return { ok: true, record: { ...rec, pdfPath, pdfExists: fs.existsSync(pdfPath) } };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

ipcMain.handle('theory:delete', async (_e, payload) => {
  try {
    const { id } = payload || {};
    if (!id) return { ok: false, message: '缺少记录编号' };
    const file = path.join(KBE_THEORY, `${id}.json`);
    if (!fs.existsSync(file)) return { ok: false, message: `找不到记录 ${id}` };
    const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
    const pdfPath = path.join(KBE_THEORY, rec.pdfName || `${rec.id}.pdf`);
    fs.unlinkSync(file);
    if (fs.existsSync(pdfPath)) {
      try { fs.unlinkSync(pdfPath); } catch {}
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
});

ipcMain.handle('app:info', () => ({
  version: app.getVersion(),
  dataDir: store.dataPath(),
}));

/**
 * 渲染进程回执关闭确认：
 *   pending —— 已收到关闭请求，暂停超时兜底（用户在弹层中做决定）
 *   save / discard —— 允许关闭
 *   cancel —— 取消本次关闭，窗口保持打开
 */
ipcMain.handle('app:closeReply', (_e, action) => {
  if (action === 'pending') {
    clearCloseReplyTimer();
    return { ok: true };
  }
  if (action === 'cancel') {
    clearCloseReplyTimer();
    allowClose = false;
    return { ok: true };
  }
  if (action === 'save' || action === 'discard') {
    clearCloseReplyTimer();
    allowClose = true;
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
    return { ok: true };
  }
  return { ok: false, message: '未知的关闭操作' };
});

// —— 本地数据备份与恢复（设置页） ——
ipcMain.handle('store:backups', () => ({
  ok: true,
  dir: store.backupPath(),
  files: store.listBackups(),
}));

ipcMain.handle('store:backupNow', () => store.createBackup());

ipcMain.handle('store:restore', (_e, name) => store.restore(String(name || '')));

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  store.init(app.getPath('userData'));
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// 退出前强制落盘，避免本地数据停留在合并写入窗口内丢失
app.on('before-quit', () => {
  try {
    store.flush();
  } catch (err) {
    console.error('退出前保存本地数据失败：', (err && err.message) || err);
  }
  // 清理预览临时文件：敏感资料的明文副本不留在 %TEMP%
  for (const dirName of ['ctr-pdf-pages', 'ctr-pdf-preview']) {
    try {
      fs.rmSync(path.join(app.getPath('temp'), dirName), { recursive: true, force: true });
    } catch {
      /* 文件被占用时忽略，交由下次启动的过期清理兜底 */
    }
  }
});
