/**
 * 软件著作权源代码抽取（按模板格式）
 *
 * 思路：解包模板 docx → 替换 document.xml 的 <w:body> 里的段落 → 重新打包。
 * 这样页眉/页脚/页边距/字体全部与模板一致。
 *
 * 用法：node scripts/gen-copyright-source-template.cjs
 * 输出：release/汽车零部件数字设计平台 软件著作权源代码.docx
 *
 * 约束：
 *   - 3000 行 = 60 页（前 1500 + 后 1500，每页 50 行）
 *   - 代码行里不插入任何解释/文件路径注释，直接是源代码本身
 *   - 宋体 10.5pt（模板 szCs=21），逐行一个段落
 *   - 保留空行，保证代码语义完整
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const JSZip = require('jszip');

// ============ 配置 ============
const ROOT = path.resolve(__dirname, '..');
const TEMPLATE = 'C:\\Users\\TechCenter15\\.trae-cn\\attachments\\f2123ad9-cd42-4751-8a0f-0c7daae529a4_e39d497d-715c-410c-a43a-eabc5930c9a7_源代码-模板.docx';
const OUT_DIR = path.join(ROOT, 'release');
const OUT_FILE = path.join(OUT_DIR, '汽车零部件数字设计平台 软件著作权源代码.docx');
const PRODUCT = '汽车零部件数字设计平台';
const VERSION = 'V1.0.0';

const PAGES = { first: 30, last: 30, rowsPerPage: 50 };

// ============ 文件优先级 ============
const PRIORITY = [
  'index.html',
  'vite.config.ts',
  'electron-builder.config.cjs',
  'electron-builder.standard.config.cjs',
  'electron/main.cjs',
  'electron/preload.cjs',
  'electron/menu.cjs',
  'electron/window.cjs',
  'src/App.tsx',
  'src/main.tsx',
  'src/api.ts',
  'src/pages/HomePage.tsx',
  'src/pages/CalculatorPage.tsx',
  'src/pages/AiOptimizePage.tsx',
  'src/pages/HelmholtzOptimizePanel.tsx',
  'src/pages/LoginPage.tsx',
  'src/pages/HistoryPage.tsx',
  'src/pages/TestReportsPage.tsx',
  'src/pages/CaeReportsPage.tsx',
  'src/pages/ProjectsPage.tsx',
  'src/pages/FmeaSearchPage.tsx',
  'src/pages/MaterialsSearchPage.tsx',
  'src/pages/TheorySearchPage.tsx',
  'src/pages/ProductLibraryPage.tsx',
  'src/formula/types.ts',
  'src/formula/registry.ts',
  'src/formula/engine.ts',
  'src/domains/acoustics/intakeSystemTransmissionLoss.ts',
  'src/domains/acoustics/helmholtzMuffler.ts',
  'src/domains/acoustics/wovenTubeSilencer.ts',
  'src/domains/acoustics/multiCavitySilencer.ts',
  'src/domains/acoustics/expansionMuffler.ts',
  'src/domains/acoustics/quarterWaveTube.ts',
  'src/ai/calibration/run.ts',
  'src/ai/calibration/runScalar.ts',
  'src/ai/calibration/report.ts',
  'src/ai/calibration/chart.ts',
  'src/components/ParamForm.tsx',
  'src/components/ChartView.tsx',
  'src/styles.css',
];

const SKIP_EXTS = new Set(['.test.ts', '.test.tsx', '.spec.ts', '.spec.tsx', '.d.ts']);
const ALLOWED_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.cjs', '.css', '.html']);
const SKIP_DIR_NAMES = new Set([
  'node_modules', 'dist', 'release', 'release-standard', '.git',
  '.trae', '.vscode', 'win-unpacked', 'proto', 'scripts',
]);

// ============ 扫描 ============
function walk(dir) {
  const out = [];
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const e of entries) {
    if (SKIP_DIR_NAMES.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      out.push(...walk(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

function collectFiles() {
  const all = walk(ROOT).filter((f) => {
    const ext = path.extname(f);
    if (!ALLOWED_EXTS.has(ext)) return false;
    if (SKIP_EXTS.has(ext)) return false;
    const base = path.basename(f);
    if (/\.test\.\w+$/.test(base)) return false;
    if (f === __filename) return false;
    return true;
  });
  const prioMap = new Map(PRIORITY.map((p, i) => [p.replace(/\//g, path.sep), i]));
  return [...all].sort((a, b) => {
    const ra = path.relative(ROOT, a);
    const rb = path.relative(ROOT, b);
    const ia = prioMap.has(ra) ? prioMap.get(ra) : Infinity;
    const ib = prioMap.has(rb) ? prioMap.get(rb) : Infinity;
    if (ia !== ib) return ia - ib;
    return ra.localeCompare(rb);
  });
}

// ============ 冻结流 ============
function buildStream(fileList) {
  const lines = [];
  for (const full of fileList) {
    let content;
    try {
      content = fs.readFileSync(full, 'utf8');
    } catch {
      continue;
    }
    // 跳过文件头含第三方版权声明的文件（整文件跳过，避免片段里出现）
    const head = content.split('\n').slice(0, 15).join('\n').toLowerCase();
    if (/copyright|licensed under|mit license|apache license|bsd license|mpl 2\.0/.test(head)) {
      continue;
    }
    content.split('\n').forEach((ln) => lines.push(ln));
  }
  return lines;
}

function sample(lines) {
  const TAKE = PAGES.rowsPerPage * PAGES.first; // 1500
  const n = lines.length;
  if (n <= TAKE * 2) return lines;
  return [...lines.slice(0, TAKE), ...lines.slice(n - TAKE)];
}

// ============ 生成 w:p 段落 XML（模板格式） ============
// 每个段落：<w:p w14:paraId="XXXXXXXX"><w:pPr><w:rPr><w:rFonts w:ascii="宋体" w:hAnsi="宋体"/><w:szCs w:val="21"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:hint="eastAsia" w:ascii="宋体" w:hAnsi="宋体"/><w:szCs w:val="21"/></w:rPr><w:t>内容</w:t></w:r></w:p>
function rhex() {
  return Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, '0').toUpperCase();
}

function escapeXml(s) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function makePara(text, isFirst) {
  const pid = rhex();
  const txt = escapeXml(text);
  const hasLeadingSpace = /^\s/.test(text);
  const leadingAttr = hasLeadingSpace ? ' xml:space="preserve"' : '';
  // 每个代码行一个段落，严格按模板格式（宋体、szCs=21 即 10.5pt）
  return `<w:p w14:paraId="${pid}"><w:pPr><w:rPr><w:rFonts w:ascii="宋体" w:hAnsi="宋体"/><w:szCs w:val="21"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:hint="eastAsia" w:ascii="宋体" w:hAnsi="宋体"/><w:szCs w:val="21"/></w:rPr><w:t${leadingAttr}>${txt}</w:t></w:r></w:p>`;
}

function makeBodyXml(lines) {
  // 第一段保留模板的 _GoBack bookmark，之后逐行塞代码
  const firstBookmark = `<w:p w14:paraId="${rhex()}"><w:pPr><w:rPr><w:rFonts w:ascii="宋体" w:hAnsi="宋体"/><w:szCs w:val="21"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:hint="eastAsia" w:ascii="宋体" w:hAnsi="宋体"/><w:szCs w:val="21"/></w:rPr><w:t>${escapeXml(lines[0] || '')}</w:t></w:r><w:bookmarkStart w:id="0" w:name="_GoBack"/><w:bookmarkEnd w:id="0"/></w:p>`;
  const rest = lines.slice(1).map((ln) => makePara(ln, false));
  return `<w:body>${firstBookmark}${rest.join('')}<w:sectPr><w:headerReference r:id="rId3" w:type="default"/><w:footerReference r:id="rId5" w:type="default"/><w:headerReference r:id="rId4" w:type="even"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1247" w:right="1797" w:bottom="1247" w:left="1797" w:header="567" w:footer="0" w:gutter="0"/><w:lnNumType w:countBy="1"/><w:cols w:space="720" w:num="1"/><w:docGrid w:type="lines" w:linePitch="286" w:charSpace="0"/></w:sectPr></w:body>`;
}

// ============ 修改页眉里的软著名称 ============
function patchHeader(xml) {
  // 模板页眉下方第二段（paraId=6FB5AB2D）是软著名称占位，用整个段落替换
  const productLine = `<w:p w14:paraId="${rhex()}"><w:pPr><w:pStyle w:val="7"/><w:ind w:right="360"/><w:jc w:val="left"/><w:rPr><w:rFonts w:hint="eastAsia" w:ascii="宋体" w:hAnsi="宋体" w:eastAsia="宋体" w:cs="宋体-简"/><w:lang w:eastAsia="zh-CN"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:hint="eastAsia" w:ascii="宋体" w:hAnsi="宋体" w:eastAsia="宋体" w:cs="宋体-简"/><w:lang w:val="en-US" w:eastAsia="zh-CN"/></w:rPr><w:t>${escapeXml(PRODUCT)}  ${escapeXml(VERSION)}</w:t></w:r></w:p>`;
  return xml.replace(
    /<w:p w14:paraId="6FB5AB2D">[\s\S]*?<\/w:p>/,
    productLine,
  );
}

// ============ 主流程 ============
async function main() {
  console.log('=== 按模板格式抽取科研版源代码 ===');
  console.log(`模板：${TEMPLATE}`);
  if (!fs.existsSync(TEMPLATE)) {
    console.error('❌ 模板文件不存在');
    process.exit(1);
  }

  const files = collectFiles();
  console.log(`候选文件：${files.length} 个`);

  const stream = buildStream(files);
  console.log(`冻结流总行数：${stream.length}`);

  const sampled = sample(stream);
  console.log(`抽样后：${sampled.length} 行  (前 ${PAGES.rowsPerPage * PAGES.first} + 后 ${PAGES.rowsPerPage * PAGES.last})`);

  // 解包模板
  const tplBuf = fs.readFileSync(TEMPLATE);
  const zip = await JSZip.loadAsync(tplBuf);

  // 替换 document.xml 的 body
  const docXml = await zip.file('word/document.xml').async('string');
  const newDocXml = docXml.replace(/<w:body>[\s\S]*?<\/w:body>/, makeBodyXml(sampled));
  zip.file('word/document.xml', newDocXml);

  // 修改页眉文字（模板里是占位符）
  const hdr1 = zip.file('word/header1.xml');
  if (hdr1) {
    const hdr1Xml = await hdr1.async('string');
    zip.file('word/header1.xml', patchHeader(hdr1Xml));
  }
  const hdr2 = zip.file('word/header2.xml');
  if (hdr2) {
    const hdr2Xml = await hdr2.async('string');
    zip.file('word/header2.xml', patchHeader(hdr2Xml));
  }

  // 写出
  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  fs.writeFileSync(OUT_FILE, buf);

  const pages = Math.ceil(sampled.length / PAGES.rowsPerPage);
  const mb = (buf.length / 1024 / 1024).toFixed(2);
  console.log('\n✅ 生成完成');
  console.log(`   文件：${path.relative(ROOT, OUT_FILE)}`);
  console.log(`   行数：${sampled.length} 行`);
  console.log(`   页数：${pages} 页`);
  console.log(`   大小：${mb} MB`);
  console.log(`\n   软件：${PRODUCT} ${VERSION}`);
  console.log(`   格式：严格跟随模板（宋体 10.5pt，A4，每页 50 行）`);
  console.log(`   内容：仅源代码，无解释/文件路径注释`);
}

main().catch((e) => {
  console.error('❌ 生成失败:', e);
  process.exit(1);
});
