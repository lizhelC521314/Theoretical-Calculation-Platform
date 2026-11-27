// ========================================================================
// gen-operation-doc.cjs
// 生成《汽车零部件数字设计平台 软件操作说明书》
// 做法：以「软件设计说明书样本」为样式模板（解包 → 替换 document.xml 正文 → 重打包），
//       插入 scripts/gen-op-shots.cjs 采集的实际界面截图。
// ========================================================================

const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');

// ============ 配置 ============
const ROOT = path.resolve(__dirname, '..');
const TEMPLATE = 'C:\\Users\\TechCenter15\\.trae-cn\\attachments\\4dc17136-06c6-400d-8063-d393170ae7cc_39880670-8e28-45e4-a5a1-4b553a718482_软件设计说明书样本.doc';
const OUT_DIR = path.join(ROOT, 'release');
const OUT_FILE = path.join(OUT_DIR, '汽车零部件数字设计平台 软件操作说明书.docx');
const SHOT_DIR = path.join(OUT_DIR, 'op-shots');
const PRODUCT = '汽车零部件数字设计平台';
const VERSION = 'V1.0.0';

// ============ 工具 ============
function escapeXml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// ============ 段落 XML 生成器 ============

function coverTitle(text) {
  return `<w:p><w:pPr><w:spacing w:line="324" w:lineRule="auto"/><w:jc w:val="center"/><w:rPr><w:rFonts w:hint="eastAsia" w:ascii="黑体" w:hAnsi="黑体" w:eastAsia="黑体" w:cs="黑体"/><w:b/><w:bCs/><w:sz w:val="48"/><w:szCs w:val="48"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:hint="eastAsia" w:ascii="黑体" w:hAnsi="黑体" w:eastAsia="黑体" w:cs="黑体"/><w:b/><w:bCs/><w:sz w:val="48"/><w:szCs w:val="48"/></w:rPr><w:t>${escapeXml(text)}</w:t></w:r></w:p>`;
}

function coverSub(text) {
  return `<w:p><w:pPr><w:spacing w:line="324" w:lineRule="auto"/><w:jc w:val="center"/><w:rPr><w:rFonts w:hint="eastAsia" w:ascii="黑体" w:hAnsi="黑体" w:eastAsia="黑体" w:cs="黑体"/><w:b/><w:bCs/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:hint="eastAsia" w:ascii="黑体" w:hAnsi="黑体" w:eastAsia="黑体" w:cs="黑体"/><w:b/><w:bCs/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr><w:t>${escapeXml(text)}</w:t></w:r></w:p>`;
}

function blankLine() {
  return `<w:p><w:pPr><w:spacing w:line="324" w:lineRule="auto"/></w:pPr></w:p>`;
}

// 目录标题：不参与自动编号
function tocTitle(text) {
  return `<w:p><w:pPr><w:spacing w:before="240" w:line="324" w:lineRule="auto"/><w:jc w:val="center"/><w:rPr><w:rFonts w:hint="eastAsia" w:ascii="黑体" w:hAnsi="黑体" w:eastAsia="黑体" w:cs="黑体"/><w:b/><w:bCs/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:hint="eastAsia" w:ascii="黑体" w:hAnsi="黑体" w:eastAsia="黑体" w:cs="黑体"/><w:b/><w:bCs/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr><w:t>${escapeXml(text)}</w:t></w:r></w:p>`;
}

function h1(text) {
  return `<w:p><w:pPr><w:pStyle w:val="2"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr><w:spacing w:line="324" w:lineRule="auto"/></w:pPr><w:r><w:rPr><w:rFonts w:hint="eastAsia"/></w:rPr><w:t>${escapeXml(text)}</w:t></w:r></w:p>`;
}

function h2(text) {
  return `<w:p><w:pPr><w:pStyle w:val="3"/><w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr><w:spacing w:line="324" w:lineRule="auto"/></w:pPr><w:r><w:rPr><w:rFonts w:hint="eastAsia"/></w:rPr><w:t>${escapeXml(text)}</w:t></w:r></w:p>`;
}

function body(text, opts = {}) {
  const { indent = true, align = '' } = opts;
  const indXml = indent ? '<w:ind w:firstLine="480"/>' : '';
  const jcXml = align ? `<w:jc w:val="${align}"/>` : '';
  return `<w:p><w:pPr><w:spacing w:line="324" w:lineRule="auto"/>${indXml}${jcXml}<w:rPr><w:szCs w:val="32"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:hint="eastAsia"/><w:szCs w:val="32"/></w:rPr><w:t>${escapeXml(text)}</w:t></w:r></w:p>`;
}

// 目录条目：左对齐、无缩进、小四号
function tocLine(text) {
  return `<w:p><w:pPr><w:spacing w:line="300" w:lineRule="auto"/><w:ind w:left="480"/><w:rPr><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:hint="eastAsia"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr><w:t>${escapeXml(text)}</w:t></w:r></w:p>`;
}

function caption(text) {
  return `<w:p><w:pPr><w:spacing w:line="324" w:lineRule="auto"/><w:jc w:val="center"/><w:rPr><w:sz w:val="21"/><w:szCs w:val="21"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:hint="eastAsia"/><w:sz w:val="21"/><w:szCs w:val="21"/></w:rPr><w:t>${escapeXml(text)}</w:t></w:r></w:p>`;
}

const pageBreak = `<w:p><w:r><w:br w:type="page"/></w:r></w:p>`;

// ============ 插图 ============
function pngSize(file) {
  const b = fs.readFileSync(file);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

function imagePara(file, rid, docPrId, captionText) {
  const { w, h } = pngSize(file);
  const MAX_W = 5_400_000;
  const MAX_H = 3_300_000;
  let cx = MAX_W;
  let cy = Math.round((MAX_W * h) / w);
  if (cy > MAX_H) {
    cy = MAX_H;
    cx = Math.round((MAX_H * w) / h);
  }
  const drawing = `<w:drawing xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${docPrId}" name="界面截图${docPrId}" descr="${escapeXml(captionText)}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${docPrId}" name="界面截图${docPrId}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>`;
  const picP = `<w:p><w:pPr><w:spacing w:before="120" w:line="240" w:lineRule="auto"/><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:sz w:val="21"/><w:szCs w:val="21"/></w:rPr>${drawing}</w:r></w:p>`;
  return picP + caption(captionText);
}

// 图片登记表（运行时填充）
const images = [];
function fig(name, captionText) {
  const file = path.join(SHOT_DIR, name + '.png');
  if (!fs.existsSync(file)) throw new Error('截图不存在：' + file);
  const idx = images.length + 1;
  const rid = 'rId' + (120 + idx);
  const media = `media/opfig${idx}.png`;
  images.push({ file, rid, media, id: 2000 + idx });
  return imagePara(file, rid, 2000 + idx, captionText);
}

// ============ 正文内容 ============
function buildBody() {
  const parts = [];

  // ---------- 封面 ----------
  parts.push(blankLine(), blankLine(), blankLine(), blankLine());
  parts.push(coverTitle(PRODUCT));
  parts.push(blankLine());
  parts.push(coverSub('软件操作说明书'));
  parts.push(blankLine(), blankLine(), blankLine());
  parts.push(coverSub(VERSION));
  parts.push(blankLine(), blankLine(), blankLine(), blankLine());
  parts.push(pageBreak);

  // ---------- 目录 ----------
  parts.push(tocTitle('目  录'));
  const toc = [
    ['1', '引言'],
    ['1.1', '编写目的'],
    ['1.2', '参考资料'],
    ['1.3', '术语和缩略词'],
    ['2', '软件概述'],
    ['2.1', '软件功能'],
    ['2.2', '软件运行'],
    ['2.3', '系统要求'],
    ['3', '系统使用'],
    ['3.1', '启动与登录'],
    ['3.2', '工作台'],
    ['3.3', '界面布局与导航'],
    ['3.4', '公式库与公式选择'],
    ['3.5', '参数输入'],
    ['3.6', '正算与结果查看'],
    ['3.7', '反算求解'],
    ['3.8', '保存、存入型号与导出'],
    ['3.9', '计算记录与方案对比'],
    ['3.10', '项目管理'],
    ['3.11', '项目校核包'],
    ['3.12', '试验报告导入与检索'],
    ['3.13', 'CAE 报告导入与检索'],
    ['3.14', '数据入库与校准'],
    ['3.15', '材料库'],
    ['3.16', '知识经验库'],
    ['3.17', '产品定义库'],
    ['3.18', '产品数据库'],
    ['3.19', 'AI 公式优化'],
    ['3.20', '设置'],
    ['3.21', '退出登录与关闭软件'],
    ['4', '常见问题与处理'],
    ['4.1', '登录与账号'],
    ['4.2', '参数输入与计算'],
    ['4.3', '反算与方案校核'],
    ['4.4', '数据导入与共享目录'],
    ['4.5', '导出与审批'],
    ['4.6', '备份与恢复'],
  ];
  for (const [num, title] of toc) {
    const isMain = !num.includes('.');
    parts.push(tocLine(isMain ? `${num}  ${title}` : `      ${num}  ${title}`));
  }
  parts.push(pageBreak);

  // ============ 1 引言 ============
  parts.push(h1('引言'));
  parts.push(h2('编写目的'));
  parts.push(body('本说明书面向使用「汽车零部件数字设计平台」（以下简称“本软件”或“平台”）开展汽车进气系统及零部件理论设计计算的工程师、设计主管与数据管理员，说明软件的启动与登录、界面导航、公式选择、参数输入、正算与反算、计算结果管理、产品验证数据管理、材料库与知识经验库使用、AI 公式优化以及系统设置等日常操作方法，并给出常见问题的处理建议。'));
  parts.push(body('阅读本说明书前，建议先了解《汽车零部件数字设计平台 软件设计说明书》中关于各理论公式的适用范围与计算假设。本说明书按“先整体、后局部，先流程、后细节”的顺序组织：第 2 章介绍软件功能、运行方式与系统要求；第 3 章按功能模块逐一说明操作步骤；第 4 章汇总常见问题与处理方法。'));

  parts.push(h2('参考资料'));
  parts.push(body('（1）《汽车零部件数字设计平台 软件设计说明书》；'));
  parts.push(body('（2）《汽车零部件数字设计平台 软件需求规格说明书》；'));
  parts.push(body('（3）GB/T 8567—2006《计算机软件文档编制规范》；'));
  parts.push(body('（4）GB/T 25000.51—2016《系统与软件工程 系统与软件质量要求和评价（SQuaRE）第 51 部分：就绪可用软件产品（RUSP）的质量要求和测试细则》。'));

  parts.push(h2('术语和缩略词'));
  parts.push(body('NVH：噪声（Noise）、振动（Vibration）与声振粗糙度（Harshness）的统称。'));
  parts.push(body('TL：传递损失（Transmission Loss），衡量消声元件或系统消声能力的指标，单位为 dB。'));
  parts.push(body('CAE：计算机辅助工程（Computer Aided Engineering），此处指有限元、声学等仿真分析。'));
  parts.push(body('FMEA：失效模式与影响分析（Failure Mode and Effects Analysis）。'));
  parts.push(body('KBE：知识工程（Knowledge Based Engineering），本软件中体现为知识经验库与产品定义库。'));
  parts.push(body('正算：由已知的关键尺寸与工况参数计算产品性能。'));
  parts.push(body('反算：由目标性能指标反推满足要求的关键尺寸。'));
  parts.push(body('UNC 路径：Windows 局域网共享目录路径，形如 \\\\服务器\\共享目录。'));

  // ============ 2 软件概述 ============
  parts.push(h1('软件概述'));
  parts.push(h2('软件功能'));
  parts.push(body('本软件以汽车进气系统及零部件的理论公式计算为核心，同时提供计算数据、验证数据与设计知识的统一管理，主要功能包括以下八个方面：'));
  parts.push(body('（1）产品理论设计。内置流体设计、结构设计、NVH 设计三个领域共 11 个计算公式：流体设计 3 个（进气系统阻力设计、多孔介质性能拟合、压力修正），结构设计 2 个（空气滤清器滤芯设计、橡胶进气软管全几何反算设计），NVH 设计 6 个（进气系统传递损失设计、亥姆霍兹消音器、膨胀腔消音器、多腔穿孔消音器、四分之一波长管消音器、编织管消音器）。每个公式同时提供正算与反算、参数敏感性分析、不确定性分析、结果曲线与计算书导出。'));
  parts.push(body('（2）项目管理与计算记录。新建与切换项目，计算记录自动绑定当前项目；支持记录检索、两条记录对比、Word/PDF 计算书导出与项目归档。'));
  parts.push(body('（3）产品验证。包括试验报告导入与检索、CAE 报告导入与检索，以及实验数据入库与模型校准（比较与分流、golden/misfit 案例库、校准触发检查、模型注册表与审计日志）。'));
  parts.push(body('（4）产品数据库。集中浏览计算库、试验库、设计档案库与可信资产库中的归档文件，支持预览、重命名、删除与跳转。'));
  parts.push(body('（5）材料库。材料卡片单条录入与批量导入、多条件检索、物性参数与曲线预览、材料清单导出。'));
  parts.push(body('（6）知识经验库。知识理论、标准&规范、设计指南、经验教训、论文/专利、FMEA 库与培训资料的导入与检索，并提供产品定义库用于产品族、型号与设计档案管理。'));
  parts.push(body('（7）AI 公式优化。以试验数据为目标标定公式中的经验系数，支持分阶段拟合、多算法求解、模型版本发布与回滚。'));
  parts.push(body('（8）设置。显示当前用户、软件授权与机器码，提供本地数据备份与恢复、审批服务（标准版）与软件版本信息。'));

  parts.push(h2('软件运行'));
  parts.push(body('本软件为 Windows 桌面单机应用，基于 Electron 与 React 构建。安装完成后可在桌面快捷方式或开始菜单中启动，运行时不需要浏览器，也不依赖外部数据库服务。计算公式、计算记录、项目、授权与配置信息均保存在本机数据目录，可在「设置 → 关于 → 数据目录」中查看。'));
  parts.push(body('材料库、知识经验库、试验库、产品数据库等模块通过局域网共享目录（UNC 路径）读写团队数据。不使用这些模块时，软件可以完全离线运行；使用这些模块前，需确认本机能够访问相应的共享目录并具备读写权限。'));
  parts.push(body('软件采用账号制管理：每位使用者使用自己的账号登录，计算记录按账号隔离，便于追溯计算责任人。同一台电脑可创建多个账号，也可由管理员统一分配账号。'));

  parts.push(h2('系统要求'));
  parts.push(body('（1）操作系统：Windows 10 / Windows 11（64 位）；'));
  parts.push(body('（2）处理器：双核 2.0 GHz 及以上；'));
  parts.push(body('（3）内存：4 GB 及以上，推荐 8 GB；'));
  parts.push(body('（4）硬盘：1 GB 及以上可用空间（不含历史计算与归档数据）；'));
  parts.push(body('（5）显示分辨率：1366×768 及以上，推荐 1920×1080；'));
  parts.push(body('（6）可选：可访问的局域网共享目录，用于材料库、知识经验库、试验库、计算库等团队数据；'));
  parts.push(body('（7）查看导出的 Word、PDF、Excel 文件需安装相应的办公软件或阅读器。'));
  parts.push(body('建议在 1920×1080 及以上分辨率下使用，以便完整显示计算界面的参数、公式说明与结果三栏布局。'));

  // ============ 3 系统使用 ============
  parts.push(h1('系统使用'));

  parts.push(h2('启动与登录'));
  parts.push(body('（1）双击桌面上的「汽车零部件数字设计平台」快捷方式，或在开始菜单中点击对应程序启动软件。首次启动需等待数秒完成初始化，随后进入登录页。'));
  parts.push(body('（2）登录页左侧为公司名称、产品名称与功能简介，右侧为登录卡片。首次使用时，点击卡片下方的「首次使用，创建管理员账号」，依次输入用户名、姓名（用于计算记录署名）与密码（至少 6 位），点击「创建并登录」。创建成功后自动进入主界面。'));
  parts.push(body('（3）已有账号时，输入用户名与密码，点击「登录」或直接按回车。用户名或密码错误时，卡片下方以红字给出提示，重新输入即可。'));
  parts.push(body('（4）如遗忘密码或需要新增账号，请联系软件管理员处理。建议每位使用者使用独立账号，避免多人共用一个账号导致计算记录无法区分责任人。'));
  parts.push(body('（5）登录成功后，主界面右上角显示当前用户姓名与角色（管理员 / 工程师）。'));
  parts.push(fig('01-login', '图3-1  系统登录界面'));

  parts.push(h2('工作台'));
  parts.push(body('（1）登录后默认进入工作台。页面顶部为欢迎语，下方为四张统计卡：已集成公式（当前 11 个）、覆盖领域（当前 3 个）、我的计算记录（当前账号的累计记录数）与「进入公式库」入口。'));
  parts.push(body('（2）「按领域浏览」按流体设计、结构设计、NVH 设计三张卡片展示公式数量与代表公式，点击卡片可直接进入对应领域的公式库。'));
  parts.push(body('（3）「最近使用」列出最近打开的 4 个公式，点击即可重新打开；当前账号还没有计算记录时，显示“还没有计算记录”的提示。'));
  parts.push(fig('02-home', '图3-2  工作台界面'));

  parts.push(h2('界面布局与导航'));
  parts.push(body('（1）主界面由左侧导航栏、顶部栏与右侧内容区组成。导航栏右边缘可左右拖动调整宽度（约 160～420 像素），调整结果会被记住，下次启动时沿用。'));
  parts.push(body('（2）导航栏自上而下依次为：工作台；项目管理；产品理论设计（公式库、计算记录、项目校核包）；产品验证（试验报告：试验报告导入、试验报告检索、数据入库与校准；虚拟验证：CAE报告导入、CAE报告检索）；产品数据库；材料库（材料数据导入、材料检索）；知识经验库（知识理论：知识理论导入、知识理论检索、产品定义库；标准&规范、设计指南、经验教训、论文/专利、FMEA库、培训）；AI（公式优化）；设置。带「›」的条目为分组，点击展开或收起，再次点击收起。'));
  parts.push(body('（3）顶部栏左侧显示当前页面名称；右侧依次为「当前项目」下拉框、当前用户名、角色与「退出登录」按钮。'));
  parts.push(body('（4）「当前项目」默认为「（临时计算）」。选择某个项目后，此后保存的计算记录自动归入该项目；切换项目只影响后续保存，不会改变已有记录。'));
  parts.push(body('（5）启动时所有分组默认折叠，只显示一级入口，便于快速定位；进入过的页面在左侧以高亮显示，分组也会自动保持展开状态。'));

  parts.push(h2('公式库与公式选择'));
  parts.push(body('（1）点击「产品理论设计 → 公式库」进入公式库。左栏「公式范围」提供全部公式、我的收藏、最近使用三种范围；「领域导航」提供全部领域、流体设计、结构设计、NVH 设计四个入口，入口右侧数字为该范围下的公式数量（当前共 11 个：流体 3 个、结构 2 个、NVH 6 个）。'));
  parts.push(body('（2）顶部工具栏提供搜索框、排序方式下拉框与结果条数。搜索框可输入“压降”“消声器”“滤芯”“软管”等关键字；排序方式支持默认排序、最近使用优先、按名称排序。'));
  parts.push(body('（3）每张公式卡片显示公式名称、领域标签、内容摘要、状态（已发布）、版本号、标准依据、与其他公式的链路关系（上游 / 下游）以及标签。点击卡片右上角的「☆」可收藏该公式，收藏后图标变为「★」，并可在「我的收藏」中快速找到。'));
  parts.push(body('（4）点击卡片任意位置或右下角的「打开计算 →」进入该公式的计算界面。'));
  parts.push(fig('03-library', '图3-3  公式库界面'));

  parts.push(h2('参数输入'));
  parts.push(body('（1）计算界面左侧为「输入参数」区，参数按系统组成分组显示。下拉型参数（如管道类型、消声器形式、连接方式）从下拉列表中选择；数值型参数直接输入数值。'));
  parts.push(body('（2）每个数值参数右侧带有单位下拉框，可切换常用单位（如 mm / m、Pa / kPa、m³/h 等）。切换单位时数值自动换算，不需要手工折算。'));
  parts.push(body('（3）参数输入后由系统自动校验：未填写、类型错误或超出取值范围时，对应输入框变为红色并给出中文说明，计算结果暂停更新，直至输入合法。'));
  parts.push(body('（4）带材料图标的参数可从材料库选择材料，系统按当前温度插值后自动带入相应物性参数；材料库不可用时，仍可手工输入数值。'));
  parts.push(body('（5）部分公式（如进气系统传递损失设计、亥姆霍兹消音器）提供「引用记录」下拉框，可引用本账号已保存的历史计算结果作为输入。若所引用的记录已被删除或失效，系统自动回退为内置公式并给出提示。'));
  parts.push(body('（6）左侧参数区宽度可拖动调整，便于查看较长的参数名称与单位。'));

  parts.push(h2('正算与结果查看'));
  parts.push(body('（1）参数输入完成后，软件在短暂停顿后自动计算（正算：由关键尺寸计算性能），无需点击计算按钮。'));
  parts.push(body('（2）中间栏显示当前公式的名称、所属领域、版本、输入说明、计算示意图与理论公式，可据此核对参数含义与理论依据。'));
  parts.push(body('（3）右侧「计算结果」按输出分组显示各项结果的符号、数值与单位，关键结果以较大字号突出显示。'));
  parts.push(body('（4）公式带有结果曲线时（如压降—流量曲线、传递损失—频率曲线），在结果下方显示曲线图，并注明横纵坐标含义与取值方式。'));
  parts.push(body('（5）「参数敏感性分析」可选择输入变量与目标结果，显示输入在 ±X% 范围内变化时结果的变化趋势，用于判断关键影响因素。'));
  parts.push(body('（6）「不确定性分析」可为输入设置相对偏差与分布类型，估算输出结果的不确定度范围，为方案评审提供裕度参考。'));
  parts.push(body('（7）输入不完整或校验未通过时，结果区不显示数值，并提示缺失的参数项；补齐参数后计算结果自动恢复。'));
  parts.push(fig('04-calc', '图3-4  公式计算界面（以进气系统阻力设计为例）'));

  parts.push(h2('反算求解'));
  parts.push(body('（1）反算即由目标性能反推关键尺寸。在计算界面右栏向下找到「反算求解」面板，点击「展开」。面板默认处于收起状态，避免占用结果区空间。'));
  parts.push(body('（2）依次选择「反算参数」（待求的输入，如系统体积流量、管径、腔体容积）、「目标结果」（用于约束的输出，如入口截面流速、压降、传递损失）与「目标值」，并选择目标值单位。'));
  parts.push(body('（3）设置「搜索区间（相对当前值）」，默认 10%～1000%，用于限定反算参数在当前值附近的搜索范围。目标值离当前结果越远，需要的搜索区间越大。'));
  parts.push(body('（4）点击「开始反算」，面板下方显示反算输入、目标结果与求解结果。'));
  parts.push(body('（5）点击结果旁的「应用到参数」，反算值回填到左侧参数区，正算结果随之更新，可据此复核是否满足目标性能。'));
  parts.push(body('（6）若提示无解，可扩大搜索区间、调整目标值，或检查其余参数是否已把可行域限制得过窄。'));
  parts.push(fig('05-calc-backsolve', '图3-5  反算求解面板'));

  parts.push(h2('保存、存入型号与导出'));
  parts.push(body('（1）计算有效后，界面右上角的「保存到记录」「存入产品型号」「导出计算书」三个按钮变为可用。'));
  parts.push(body('（2）「保存到记录」把当前输入、输出、公式版本与计算人保存为一条计算记录。顶部「当前项目」为「（临时计算）」时记录归入临时计算，否则归入当前项目。保存成功后界面给出提示。'));
  parts.push(body('（3）「存入产品型号」把本次计算写入产品定义库中的型号：点击后在下拉框中选择型号，再点「确认存入」。存入会追加一条计算记录并补充关键参数，结论初始为「待判定」，需到型号的「计算与校核」页确认；若型号已发布，会退回草稿状态。产品定义库中还没有型号时，下拉框会提示先创建产品族与型号。'));
  parts.push(body('（4）「导出计算书」把公式信息、输入参数、材料绑定、输出结果、标准依据与适用条件导出为 CSV 文件（默认文件名形如 fluid_intakeSystemResistance_计算记录.csv），在系统弹出的保存对话框中指定位置。'));
  parts.push(body('（5）需要 Word 或 PDF 格式的整本项目计算书时，可到「计算记录」或「项目管理」中按项目导出。'));

  parts.push(h2('计算记录与方案对比'));
  parts.push(body('（1）点击「产品理论设计 → 计算记录」进入记录页。顶部筛选可选择「全部记录」「临时计算（未绑定项目）」或某个具体项目。'));
  parts.push(body('（2）搜索框按公式名称或公式编号过滤，右侧显示当前筛选下的记录条数。'));
  parts.push(body('（3）勾选任意两条记录后，「对比所选两项」按钮可用，点击进入方案对比页，并列查看两组输入与结果的差异。'));
  parts.push(body('（4）「导出 Word 计算书」「导出 PDF 计算书」把当前筛选下的记录导出为整本计算书，便于评审与归档。'));
  parts.push(body('（5）每条记录显示公式名称、所属项目（或临时计算）、领域、公式编号、公式版本与保存时间；右侧提供「重新计算」与「删除」。点击「重新计算」回到该公式并载入当时的参数。'));
  parts.push(body('（6）删除记录只影响本机存档，删除后不可恢复，操作前请确认。'));
  parts.push(fig('06-history', '图3-6  计算记录界面'));

  parts.push(h2('项目管理'));
  parts.push(body('（1）点击「项目管理」进入项目页。左侧为「新建项目」表单，其中客户与项目代号为必填项，产品名称、产品版本与项目说明为选填项；项目名称由客户与项目代号自动组合显示。'));
  parts.push(body('（2）点击「创建并设为当前项目」创建项目并立即切换为当前项目。客户或项目代号为空时按钮不可用；同名项目会被拒绝创建并给出提示。'));
  parts.push(body('（3）右侧项目列表以卡片形式展示每个项目：项目名称、版本、当前项目标记、产品名称、计算记录条数、创建时间与说明。'));
  parts.push(body('（4）项目卡片上的操作包括：「设为当前项目」「导出 Word」「导出 PDF」「归档到数据库」「删除」。项目没有计算记录时，导出与归档按钮不可用。'));
  parts.push(body('（5）「归档到数据库」把项目计算书写入产品数据库的计算库，并带上项目引用的 FMEA 条目；归档完成后提示归档路径，便于核对文件确实写入了共享目录。'));
  parts.push(body('（6）项目列表末尾的「临时计算」卡片汇总未绑定项目的记录，可在此切换为临时计算、导出临时计算书或归档。'));
  parts.push(body('（7）删除项目只删除项目本身及其与计算记录的绑定关系，不会删除共享目录中已归档的文件。'));
  parts.push(fig('07-projects', '图3-7  项目管理界面'));

  parts.push(h2('项目校核包'));
  parts.push(body('（1）点击「产品理论设计 → 项目校核包」进入校核页。页面顶部选择项目（默认为当前项目），点击「重新读取记录」按最新记录重新复算。'));
  parts.push(body('（2）统计卡显示记录总数、复算一致、公式升级、复算不符、无法复算，以及合规通过 / 不通过数量。'));
  parts.push(body('（3）「判定准则」区可设置复算容差（默认 0.01%），点击「添加准则」补充判定规则。未设置准则时，系统只做版本与复算核对，合规性一律记为「未判定」。'));
  parts.push(body('（4）记录表按公式列出记录时间、记录版本与当前版本、复算结论、合规结论与偏差说明，用于识别公式升级后结果发生变化的记录。'));
  parts.push(body('（5）点击「导出校核包 CSV」把校核结果导出为文件，可随项目评审材料一并提交。'));
  parts.push(fig('08-project-check', '图3-8  项目校核包界面'));

  parts.push(h2('试验报告导入与检索'));
  parts.push(body('（1）试验报告以 PDF 文件归档。点击「产品验证 → 试验报告 → 试验报告导入」，点击「选择 PDF 试验报告」，选择一份或多份 PDF。'));
  parts.push(body('（2）系统读取 PDF 文字层并自动提取客户、项目、试验项、数值、零部件、版本、日期等元信息。解析失败的条目会提示原因，可在下方手工补全。'));
  parts.push(body('（3）逐份核对提取结果，补全缺失字段后确认归档。归档后的报告进入试验库，可在「试验报告检索」中查询。'));
  parts.push(body('（4）「试验报告检索」按客户、项目、试验项、零部件等条件筛选，列表显示文件名与关键元信息，可预览 PDF 原文并按需导出。'));
  parts.push(body('（5）导入前建议确认 PDF 为文字版而非扫描图片；扫描件不包含文字层，无法自动提取元信息，需要手工录入。'));

  parts.push(h2('CAE 报告导入与检索'));
  parts.push(body('（1）点击「产品验证 → 虚拟验证 → CAE报告导入」，选择 CAE 报告文件，填写项目、零部件、工况等元信息后归档。'));
  parts.push(body('（2）归档的 CAE 报告进入 CAE 报告库，可在「CAE报告检索」中按项目、零部件与关键字检索并预览。'));
  parts.push(body('（3）CAE 报告主要用于与理论计算结果、试验结果对照分析，不直接参与公式计算。'));

  parts.push(h2('数据入库与校准'));
  parts.push(body('（1）点击「产品验证 → 试验报告 → 数据入库与校准」，页面包含三个页签：报告导入与列表、比较与分流、案例库与审计。'));
  parts.push(body('（2）「报告导入与列表」：点击「选择实验报告（JSON / Excel / Word）」导入试验数据，系统解析后显示导入结果与已入库报告数量，可查看每份报告的关键量。'));
  parts.push(body('（3）「比较与分流」：选择比较对象与对比配置，运行比较后查看比较结果。结论为 PASS 的数据进入 golden 案例；标记为 SUSPECT 的数据退回补测，不得进入校准集。'));
  parts.push(body('（4）「案例库与审计」：查看 golden 高精案例与 misfit 偏差案例（misfit 必须填写根因标签）；执行「校准触发检查」判断是否需要触发公式校准；在「模型注册表」中发布或回滚模型版本；「审计日志」按实体编号追溯数据操作记录。'));

  parts.push(h2('材料库'));
  parts.push(body('（1）「材料库 → 材料数据导入」支持单条录入与批量导入。先选择材料类型（常规材料 / 超弹性 / 流体），再填写牌号、系列号、供应商、状态、温度及相应物性参数；曲线类数据可按提示粘贴多行“横坐标,纵坐标”数据。'));
  parts.push(body('（2）右侧「待入库预览」列出本次录入的条目，核对无误后归档。归档写入共享材料库目录，导入成功后即可在「材料检索」中查到。'));
  parts.push(body('（3）「材料检索」顶部显示服务器状态（可达 / 不可达）。筛选条件包括牌号 / 系列号 / 文件名关键字、材料类型、状态、温度、最小弹性模量与供应商，并可选择排序方式。'));
  parts.push(body('（4）工具栏提供「刷新」「整理文件名」「导出清单」；列表显示类型、牌号、系列号、供应商、状态、温度、归档时间、大小与完整文件名。'));
  parts.push(body('（5）选中一条记录后，右侧显示该材料的参数与曲线；双击记录可用本机关联软件打开原文件。'));
  parts.push(body('（6）若提示“读取材料库失败”或服务器不可达，请检查网络连接、共享目录地址与访问权限。'));

  parts.push(h2('知识经验库'));
  parts.push(body('（1）知识经验库按资料类型分为知识理论、标准&规范、设计指南、经验教训、论文/专利、FMEA库与培训七类。除知识理论外，其余各类均采用“资料导入 + 资料检索”两个页面。'));
  parts.push(body('（2）资料导入的一般步骤：选择文件（Word / PDF / Excel / PPT 等），填写标题、分类、标签、适用零部件等元信息，预览解析结果后确认入库。'));
  parts.push(body('（3）资料检索的一般步骤：按分类、标签或关键字检索，选中结果后查看正文或封面，可将条目引用到当前项目。'));
  parts.push(body('（4）「知识理论」除导入与检索外，还提供「产品定义库」入口，用于管理产品族、型号与设计档案。'));
  parts.push(body('（5）「FMEA 库」支持 FMEA 表导入与检索，按项目与零部件查看失效模式、严重度（S）、频度（O）、探测度（D）与风险等级，并可被项目归档引用。'));
  parts.push(body('（6）「培训」用于沉淀培训资料，导入时可提取封面，检索时可在线预览。'));
  parts.push(body('（7）知识经验库的读写依赖共享目录；共享目录不可达时，导入与检索会给出失败提示，需先恢复网络与权限。'));

  parts.push(h2('产品定义库'));
  parts.push(body('（1）入口为「知识经验库 → 知识理论 → 产品定义库」。页面顶部显示产品族、型号与已发布型号的数量统计。'));
  parts.push(body('（2）点击「+ 新建产品族」填写产品族名称；在产品族下点击「+ 新建型号」填写型号 P/N 与名称。型号 P/N 必须唯一，重复时拒绝创建。'));
  parts.push(body('（3）型号页签包括：需求、关键参数、计算与校核、版本基线、相似型号、发布门禁。'));
  parts.push(body('（4）「计算与校核」汇总该型号的计算记录与校核结论。从计算界面「存入产品型号」后，需在此确认结论，型号才能继续流转。'));
  parts.push(body('（5）「相似型号」默认在全库范围比对，可切换为只看同族，用于复用成熟设计、缩短新方案的设计周期。'));
  parts.push(body('（6）「发布门禁」检查型号的需求、参数、计算与校核是否完整；通过后发布，生成版本基线，并自动把设计档案归档到产品数据库的型号设计档案库。'));
  parts.push(body('（7）支持「存为模板」「从模板新建」与「手工新建模板」，用于系列化产品的快速派生。'));

  parts.push(h2('产品数据库'));
  parts.push(body('（1）点击「产品数据库」进入集中浏览页。顶部显示服务器状态与各库路径：计算库、试验库、设计档案库、可信资产库，并统计计算书、试验报告、型号档案与可信资产数量。'));
  parts.push(body('（2）通过页签切换「理论计算库」「试验测试库」「型号设计档案」「可信资产库」，左侧列出文件，右侧预览内容。'));
  parts.push(body('（3）计算书来自项目管理中的「归档到数据库」；试验报告来自试验报告归档；型号设计档案在型号发布时自动生成；可信资产由计算书与试验表匹配生成。'));
  parts.push(body('（4）文件操作包括预览、打开所在目录、重命名与删除。删除会直接作用于共享目录，请谨慎操作。'));
  parts.push(body('（5）服务器不可达时页面给出提示，并保留「去项目管理」「去产品定义库」等跳转入口，便于先完成归档再回来查看。'));

  parts.push(h2('AI 公式优化'));
  parts.push(body('（1）点击「AI → 公式优化」进入向导页，页面按「选择公式与数据 → 字段映射 → 参数与算法 → 结果与采纳」四个步骤组织。'));
  parts.push(body('（2）第一步选择待优化公式（当前支持编织管消音器、亥姆霍兹消音器等已内置标定策略的公式），再选择数据来源：「实验库已入库曲线」或「导入 Excel」。模型版本可选 M0 基线（如 C_R / A_L / B_L 三参数）、M1 镜像修正、M2 高频饱和等，并显示各自适用的频带。'));
  parts.push(body('（3）第二步完成字段映射：把数据文件的列映射到频率、传递损失等字段。映射不完整时无法进入下一步。'));
  parts.push(body('（4）第三步设置待标定参数、算法（最小二乘、Nelder–Mead、粒子群、遗传算法等）以及分阶段、bootstrap 等选项，然后开始计算。'));
  parts.push(body('（5）第四步查看拟合曲线与指标（残差、拟合优度），确认后采纳并按流程发布为新的模型版本。发布后计算页面自动启用新系数，历史计算记录保持原版本口径。'));
  parts.push(body('（6）已发布模型的查看与回滚在「数据入库与校准 → 案例库与审计 → 模型注册表」中进行。'));
  parts.push(fig('09-ai', '图3-9  AI 公式优化界面'));

  parts.push(h2('设置'));
  parts.push(body('（1）点击「设置」进入设置页，页面按卡片分区显示。'));
  parts.push(body('（2）「当前用户」显示用户名、姓名与角色。'));
  parts.push(body('（3）「软件授权」显示授权状态（已授权 / 未授权（试用模式））与机器码；未授权时可输入授权码并点击「激活」。'));
  parts.push(body('（4）「数据备份」说明每天首次启动自动备份一次、保留最近 7 天；点击「立即备份」手动备份，点击「刷新列表」查看备份文件，备份项右侧的「恢复」用于回滚（恢复前会自动备份当前数据）。'));
  parts.push(body('（5）标准版另有「审批服务（解密端）」「审批客户端（导出方）」与「手动令牌解密」分区，用于导出文件的审批与解密；科研版不显示这些分区。'));
  parts.push(body('（6）「关于」显示产品名称、版本类型、版本号、公司、数据目录与版权信息，数据目录可用于定位本地数据与备份文件。'));
  parts.push(fig('09-settings', '图3-10  设置界面'));

  parts.push(h2('退出登录与关闭软件'));
  parts.push(body('（1）点击右上角「退出登录」返回登录页，可切换账号。若当前编辑页面存在未保存的修改，会弹出「未保存的修改」对话框，提供「保存并退出」「放弃修改」「取消」三个选项。'));
  parts.push(body('（2）选择「保存并退出」时，先执行当前页面的保存动作，保存失败会停留在对话框并提示原因；选择「放弃修改」直接丢弃未保存内容；选择「取消」返回继续编辑。'));
  parts.push(body('（3）直接关闭主窗口时同样会拦截未保存修改并弹出上述对话框，确认后才真正退出，避免误操作丢失数据。'));

  // ============ 4 常见问题与处理 ============
  parts.push(h1('常见问题与处理'));
  parts.push(h2('登录与账号'));
  parts.push(body('（1）提示用户名或密码错误：确认大小写与输入法状态后重新输入；连续失败请联系管理员核对账号。'));
  parts.push(body('（2）首次使用无法登录：需先在登录页点击「首次使用，创建管理员账号」创建账号，密码不少于 6 位。'));
  parts.push(body('（3）需要多人使用时，请为每位使用者建立独立账号，计算记录按账号隔离，便于追溯。'));

  parts.push(h2('参数输入与计算'));
  parts.push(body('（1）输入框变红且结果不更新：按红色提示检查是否为空、是否为数字、是否超出取值范围。'));
  parts.push(body('（2）单位切换后数值变化：单位切换会自动换算，属正常现象；若结果与预期不符，检查单位是否选错。'));
  parts.push(body('（3）结果为空：多为必填参数缺失或组合参数未选择（如下拉框未选），补齐后自动恢复计算。'));
  parts.push(body('（4）引用的历史记录提示失效：原记录已被删除或公式版本发生变化，系统已回退为内置公式，可重新选择记录或手工输入。'));

  parts.push(h2('反算与方案校核'));
  parts.push(body('（1）反算无解：扩大搜索区间，放宽目标值，或检查其余参数是否已限制可行域。'));
  parts.push(body('（2）反算结果与手工试算差异较大：确认反算参数与目标结果选择正确，并核对目标值单位。'));
  parts.push(body('（3）项目校核显示“复算不符”：多为公式版本升级导致，需按校核包的偏差说明逐条确认，必要时重新计算并保存记录。'));

  parts.push(h2('数据导入与共享目录'));
  parts.push(body('（1）材料库、知识经验库、产品数据库提示不可达：检查网络、共享目录地址（\\\\服务器\\共享目录）与账号权限。'));
  parts.push(body('（2）PDF 试验报告无法解析：扫描件不含文字层，需手工补全元信息，或改用文字版 PDF。'));
  parts.push(body('（3）Excel 导入失败：检查表头是否与字段映射要求一致，避免合并单元格与空行。'));
  parts.push(body('（4）导入后检索不到：确认归档是否成功，并点击检索页的「刷新」。'));

  parts.push(h2('导出与审批'));
  parts.push(body('（1）导出无响应：确认保存路径有写入权限、磁盘空间充足，且目标文件未被其他程序占用。'));
  parts.push(body('（2）标准版导出提示等待审批：需由审批人在「设置 → 审批服务」中点击「解密」；解密令牌 5 分钟内有效，超时需重新导出。'));
  parts.push(body('（3）导出的 CSV 用 Excel 打开乱码：文件已带 UTF-8 BOM；若仍乱码，可用 Excel 的「数据 → 自文本」按 UTF-8 编码导入。'));

  parts.push(h2('备份与恢复'));
  parts.push(body('（1）数据异常或误删：到「设置 → 数据备份」查看最近 7 天的备份，选择合适的时间点点击「恢复」。'));
  parts.push(body('（2）恢复前系统会自动备份当前数据，但仍建议先手工点击「立即备份」。'));
  parts.push(body('（3）更换电脑时，可复制数据目录到新电脑的对应位置后再启动软件。'));

  return parts.join('');
}

// ============ 主流程 ============
async function main() {
  console.log('=== 生成软件操作说明书 ===');
  console.log('模板：' + TEMPLATE);

  const buf = fs.readFileSync(TEMPLATE);
  const zip = await JSZip.loadAsync(buf);

  const origDoc = await zip.file('word/document.xml').async('string');
  const bodyStartMatch = origDoc.match(/<w:body\b[^>]*>/);
  const sectPrMatch = origDoc.match(/<w:sectPr\b/);
  const closeBodyMatch = origDoc.match(/<\/w:body>/);
  if (!bodyStartMatch || !sectPrMatch || !closeBodyMatch) {
    throw new Error('模板 document.xml 未找到必要标签');
  }

  const openTag = bodyStartMatch[0];
  const before = origDoc.slice(0, bodyStartMatch.index + openTag.length);
  const after = origDoc.slice(sectPrMatch.index);

  const newBodyContent = buildBody();
  zip.file('word/document.xml', before + '\n' + newBodyContent + '\n' + after);

  // 写入截图并补充关系
  const relsPath = 'word/_rels/document.xml.rels';
  let relsXml = await zip.file(relsPath).async('string');
  for (const img of images) {
    zip.file('word/' + img.media, fs.readFileSync(img.file));
    if (!relsXml.includes(`Id="${img.rid}"`)) {
      relsXml = relsXml.replace(
        '</Relationships>',
        `<Relationship Id="${img.rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${img.media}"/></Relationships>`,
      );
    }
  }
  zip.file(relsPath, relsXml);

  // 模板未声明 png 类型时补充，避免图片在 Word 中显示为红叉
  const ctPath = '[Content_Types].xml';
  const ctFile = zip.file(ctPath);
  if (ctFile) {
    const ct = await ctFile.async('string');
    if (!/Extension="png"/i.test(ct)) {
      zip.file(
        ctPath,
        ct.replace('</Types>', '<Default Extension="png" ContentType="image/png"/></Types>'),
      );
    }
  }

  // 文档标题（若模板 core.xml 中有 dc:title）
  const corePath = 'docProps/core.xml';
  const coreFile = zip.file(corePath);
  if (coreFile) {
    const core = await coreFile.async('string');
    const next = core.replace(
      /<dc:title>[\s\S]*?<\/dc:title>/,
      `<dc:title>${escapeXml(PRODUCT + ' 软件操作说明书')}</dc:title>`,
    );
    zip.file(corePath, next);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const out = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  fs.writeFileSync(OUT_FILE, out);
  console.log('OK ->', OUT_FILE, (out.length / 1024).toFixed(1) + ' KB', '图片', images.length, '张');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
