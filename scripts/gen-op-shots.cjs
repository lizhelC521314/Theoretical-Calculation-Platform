// 为《软件操作说明书》采集界面截图
// 用法一（推荐，真实客户端）：先 npm run dev:web，再启动 Electron（--remote-debugging-port=9222），
//   然后 node scripts/gen-op-shots.cjs
// 用法二（浏览器调试）：SHOT_BROWSER=1 时自行拉起 Chrome 访问 localhost:5173
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'release', 'op-shots');
const URL = process.env.SHOT_URL || 'http://localhost:5173';
const CDP = process.env.CDP_URL || 'http://127.0.0.1:9222';
const CHROME = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function clickNav(page, label, parentLabel) {
  let ok = await page.evaluate((label) => {
    const btns = [...document.querySelectorAll('.sidebar-nav .nav-item')];
    const b = btns.find((x) => (x.textContent || '').includes(label));
    if (!b) return false;
    b.click();
    return true;
  }, label);
  if (!ok && parentLabel) {
    await page.evaluate((parentLabel) => {
      const btns = [...document.querySelectorAll('.sidebar-nav .nav-item')];
      const b = btns.find((x) => (x.textContent || '').includes(parentLabel));
      if (b) b.click();
    }, parentLabel);
    await sleep(450);
    ok = await page.evaluate((label) => {
      const btns = [...document.querySelectorAll('.sidebar-nav .nav-item')];
      const b = btns.find((x) => (x.textContent || '').includes(label));
      if (!b) return false;
      b.click();
      return true;
    }, label);
  }
  if (!ok) console.warn('未找到导航项：' + label);
  await sleep(500);
}

async function clickText(page, selector, text) {
  const ok = await page.evaluate(
    (selector, text) => {
      const els = [...document.querySelectorAll(selector)];
      const el = els.find((x) => (x.textContent || '').includes(text));
      if (!el) return false;
      el.click();
      return true;
    },
    selector,
    text,
  );
  if (!ok) console.warn('未找到按钮：' + text);
  await sleep(400);
}

async function shot(page, name) {
  await page.evaluate(() => document.fonts.ready);
  await sleep(600);
  const file = path.join(OUT_DIR, name + '.png');
  await page.screenshot({ path: file });
  console.log('shot ->', file);
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  let browser;
  let page;
  if (process.env.SHOT_BROWSER === '1') {
    browser = await puppeteer.launch({
      executablePath: CHROME,
      headless: 'new',
      args: ['--window-size=1600,1000', '--font-render-hinting=none'],
    });
    page = await browser.newPage();
    await page.setViewport({ width: 1600, height: 1000, deviceScaleFactor: 1.5 });
    await page.goto(URL, { waitUntil: 'networkidle2' });
  } else {
    browser = await puppeteer.connect({ browserURL: CDP, defaultViewport: null });
    const pages = await browser.pages();
    page = pages.find((p) => (p.url() || '').includes('localhost:5173')) || pages[0];
    if (!page) throw new Error('未找到 Electron 窗口页面');
    await page.reload({ waitUntil: 'networkidle2' });
  }

  // 1 登录页
  await page.waitForSelector('.login-page', { timeout: 30000 });
  await shot(page, '01-login');

  // 注册并登录（若账号已存在则直接登录）
  await clickText(page, '.login-card button', '首次使用');
  await sleep(400);
  const inputs = await page.$$('.login-card input');
  if (inputs.length >= 3) {
    await inputs[0].type('engineer01');
    await inputs[1].type('王工');
    await inputs[2].type('123456');
    await clickText(page, '.login-card button', '创建并登录');
  }
  await sleep(1200);
  let logged = await page.$('.app-shell');
  if (!logged) {
    const again = await page.$$('.login-card input');
    if (again.length >= 2) {
      await again[0].type('engineer01');
      await again[again.length - 1].type('123456');
      await clickText(page, '.login-card button', '登录');
    }
    await sleep(1200);
  }
  await page.waitForSelector('.app-shell', { timeout: 15000 });
  await shot(page, '02-home');

  // 2 新建演示项目并截图
  await clickNav(page, '项目管理');
  await page.waitForSelector('.projects-page');
  const projInputs = await page.$$('.project-create input');
  if (projInputs.length >= 4) {
    await projInputs[0].type('长安汽车');
    await projInputs[1].type('CS75-2025');
    await projInputs[2].type('空气滤清器总成');
    await projInputs[3].type('V1.0');
    await clickText(page, '.project-create button', '创建并设为当前项目');
    await sleep(800);
  }
  await shot(page, '07-projects');

  // 3 公式库
  await clickNav(page, '公式库', '产品理论设计');
  await page.waitForSelector('.library-page');
  await shot(page, '03-library');

  // 4 计算界面
  await page.click('.formula-card');
  await page.waitForSelector('.calc-page');
  await sleep(1500);
  await shot(page, '04-calc');

  // 5 反算求解面板
  const bsBlock = await page.evaluateHandle(() =>
    [...document.querySelectorAll('.unc-block')].find((x) =>
      (x.textContent || '').includes('反算求解'),
    ),
  );
  const bsEl = bsBlock.asElement();
  if (bsEl) {
    await bsEl.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await sleep(400);
    const bsBtn = await bsEl.evaluateHandle((el) =>
      [...el.querySelectorAll('.unc-head button')].find((b) => (b.textContent || '').includes('展开')),
    );
    if (bsBtn.asElement()) {
      await bsBtn.asElement().click();
      await sleep(600);
    }
    await page.evaluate(() => document.fonts.ready);
    await bsEl.screenshot({ path: path.join(OUT_DIR, '05-calc-backsolve.png') });
    console.log('shot -> 05-calc-backsolve.png');
  } else {
    console.warn('未找到反算求解面板');
  }

  // 6 保存计算记录
  await clickText(page, '.calc-actions button', '保存到记录');
  await sleep(800);

  // 7 计算记录
  await clickNav(page, '计算记录', '产品理论设计');
  await sleep(900);
  await shot(page, '06-history');

  // 8 项目校核包
  await clickNav(page, '项目校核包', '产品理论设计');
  await clickText(page, '.project-check-page button, button', '重新读取记录');
  await sleep(1200);
  await shot(page, '08-project-check');

  // 9 AI 公式优化
  await clickNav(page, '公式优化', 'AI');
  await sleep(1500);
  await shot(page, '09-ai');

  // 10 设置
  await clickNav(page, '设置');
  await page.waitForSelector('.settings-page');
  await sleep(700);
  await shot(page, '09-settings');

  await browser.disconnect();
  console.log('done');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
