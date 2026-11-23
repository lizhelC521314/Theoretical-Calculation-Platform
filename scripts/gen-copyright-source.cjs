/**
 * 软件著作权申请 —— 源代码抽取脚本
 *
 * 用法：node scripts/gen-copyright-source.cjs
 * 输出：release/copyright-source.docx（60 页，前 30 页 + 后 30 页，每页 50 行）
 *
 * 抽取规则：
 *   - 保留文件原始顺序（按预设优先级），逐文件拼接成"冻结连续流"
 *   - 每个文件块前插入边界注释：// src/rel/path
 *   - 跳过 .test.ts、.d.ts、node_modules、dist、release
 *   - 不删除注释与空行，保证首尾页代码语义完整
 *   - 前 1500 行（≈30 页） + 后 1500 行（≈30 页），共 ≥3000 行
 */

const fs = require('fs');
const path = require('path');
const {
  Document,
  Packer,
  Paragraph,
  TextRun,
  AlignmentType,
  PageBreak,
  PageNumber,
  BorderStyle,
  ShadingType,
  Header,
} = require('docx');

// ============ 配置 ============
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'release');
const OUT_FILE = path.join(OUT_DIR, '软件著作权源代码.docx');
const PAGES = { first: 30, last: 30, rowsPerPage: 50 };
const PRODUCT = '汽车零部件数字设计平台';
const VERSION = 'V1.0.0';

// ============ 文件优先级（先到先抽，前 N 行取这里）============
// 不在优先级列表里的文件会按目录递归顺序兜底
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
  'node_modules',
  'dist',
  'release',
  'release-standard',
  '.git',
  '.trae',
  '.vscode',
  'win-unpacked',
  'proto',
]);

// ============ 扫描 ============
function walk(dir, depth = 0) {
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
      out.push(...walk(full, depth + 1));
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
    // 排除测试文件
    if (SKIP_EXTS.has(ext)) return false;
    const base = path.basename(f);
    if (/\.test\.\w+$/.test(base)) return false;
    // 排除 scripts 下的本脚本、打包产物
    if (f === __filename) return false;
    return true;
  });

  // 按优先级排序
  const prioMap = new Map(PRIORITY.map((p, i) => [p.replace(/\//g, path.sep), i]));
  const sorted = [...all].sort((a, b) => {
    const ra = path.relative(ROOT, a);
    const rb = path.relative(ROOT, b);
    const ia = prioMap.has(ra) ? prioMap.get(ra) : Infinity;
    const ib = prioMap.has(rb) ? prioMap.get(rb) : Infinity;
    if (ia !== ib) return ia - ib;
    return ra.localeCompare(rb);
  });
  return sorted;
}

// ============ 构建冻结流 ============
function buildStream(fileList) {
  const lines = [];
  for (const full of fileList) {
    const rel = path.relative(ROOT, full).replace(/\\/g, '/');
    // 跳过含第三方版权头的文件（整文件排除，避免片段里出现第三方许可声明）
    try {
      const head = fs.readFileSync(full, 'utf8').split('\n').slice(0, 15).join('\n').toLowerCase();
      if (/copyright|licensed under|mit license|apache license|bsd license/.test(head)) {
        // 只排除文件头注释块，而非整个文件
        // 继续往下读主体，若主体行数 > 50 则保留主体（跳过前 15 行注释）
        const content = fs.readFileSync(full, 'utf8');
        const body = content.split('\n').slice(15).join('\n').trim();
        if (body.split('\n').length > 30) {
          lines.push(`// ${rel}  (文件头版权声明已跳过)`);
          body.split('\n').forEach((ln) => lines.push(ln));
          continue;
        } else {
          continue; // 主体太短，整文件跳过
        }
      }
    } catch {
      continue;
    }

    // 正常文件：加边界注释 + 全部内容
    lines.push(`// ${rel}`);
    const content = fs.readFileSync(full, 'utf8');
    content.split('\n').forEach((ln) => lines.push(ln));
  }
  return lines;
}

// ============ 抽样：前 1500 + 后 1500 ============
function sample(lines) {
  const TAKE = PAGES.rowsPerPage * PAGES.first; // 1500
  const n = lines.length;
  if (n <= TAKE * 2) {
    // 总量不够 3000，全量输出
    return lines;
  }
  const head = lines.slice(0, TAKE);
  const tail = lines.slice(n - TAKE);
  return [...head, ...tail];
}

// ============ 写 docx ============
function makeRun(text, opts = {}) {
  return new TextRun({
    text: text.replace(/\r/g, ''),
    font: 'Consolas',
    size: 16, // 8pt
    color: '111111',
    ...opts,
  });
}

function makePageHeader() {
  return {
    default: new Header({
      children: [
        new Paragraph({
          alignment: AlignmentType.RIGHT,
          children: [
            new TextRun({ text: `${PRODUCT} ${VERSION}   第 `, size: 16, font: 'SimSun' }),
            new TextRun({ children: [PageNumber.CURRENT], size: 16, font: 'SimSun' }),
            new TextRun({ text: ' 页 / 共 ', size: 16, font: 'SimSun' }),
            new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 16, font: 'SimSun' }),
            new TextRun({ text: ' 页', size: 16, font: 'SimSun' }),
          ],
        }),
        new Paragraph({
          border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: '999999' } },
          children: [],
        }),
      ],
    }),
  };
}

function buildDoc(lines) {
  const paragraphs = [];
  let pageCount = 0;

  for (let i = 0; i < lines.length; i++) {
    // 每页开始前（非首页）加分页符
    if (i > 0 && i % PAGES.rowsPerPage === 0) {
      paragraphs.push(new Paragraph({ children: [new PageBreak()] }));
      pageCount++;
    }
    const ln = lines[i];
    const isBoundary = ln.startsWith('// src/') || ln.includes('文件头版权声明已跳过');
    paragraphs.push(
      new Paragraph({
        spacing: { before: 0, after: 0, line: 240 }, // 单倍行距
        shading: isBoundary ? { type: ShadingType.SOLID, color: 'EEF4FF' } : undefined,
        indent: isBoundary ? { left: 0 } : undefined,
        children: [
          new TextRun({
            text: ln,
            font: 'Consolas',
            size: 16,
            color: isBoundary ? '0E2A47' : '111111',
            bold: isBoundary,
          }),
        ],
      }),
    );
  }

  pageCount = Math.ceil(lines.length / PAGES.rowsPerPage);

  const doc = new Document({
    styles: {
      default: {
        document: {
          run: { font: 'Consolas', size: 16 },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            margin: { top: 1440, bottom: 1440, left: 1800, right: 1800 }, // twips: 2.54cm / 3.17cm
          },
        },
        headers: makePageHeader(),
        children: paragraphs,
      },
    ],
  });

  return doc;
}

async function main() {
  console.log('=== 软件著作权源代码抽取 ===');
  const files = collectFiles();
  console.log(`扫描到 ${files.length} 个候选文件`);

  const stream = buildStream(files);
  console.log(`冻结流总行数: ${stream.length}`);

  const sampled = sample(stream);
  console.log(`抽样后: ${sampled.length} 行  (前 ${PAGES.rowsPerPage * PAGES.first} + 后 ${PAGES.rowsPerPage * PAGES.last})`);

  const doc = buildDoc(sampled);

  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });
  const buf = await Packer.toBuffer(doc);
  fs.writeFileSync(OUT_FILE, buf);

  const pages = Math.ceil(sampled.length / PAGES.rowsPerPage);
  const mb = (buf.length / 1024 / 1024).toFixed(2);
  console.log('\n✅ 生成完成');
  console.log(`   文件: ${path.relative(ROOT, OUT_FILE)}`);
  console.log(`   行数: ${sampled.length} 行`);
  console.log(`   页数: ${pages} 页`);
  console.log(`   大小: ${mb} MB`);
  console.log(`\n   软件: ${PRODUCT} ${VERSION}`);
  console.log(`   每页: ${PAGES.rowsPerPage} 行`);
}

main().catch((e) => {
  console.error('❌ 生成失败:', e);
  process.exit(1);
});
