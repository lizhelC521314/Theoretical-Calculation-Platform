// ========================================================================
// gen-design-doc.cjs
// 按模板（软件设计说明书样本.doc，实为 docx）生成 汽车零部件数字设计平台 的软件设计说明书
// 做法：解包模板 → 替换 document.xml 的 <w:body> → 重新打包
// 只替换正文；styles.xml / numbering.xml / header1.xml / settings.xml / media / embeddings 等全部保留
// ========================================================================

const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');

// ============ 配置 ============
const ROOT = path.resolve(__dirname, '..');
const TEMPLATE = 'C:\\Users\\TechCenter15\\.trae-cn\\attachments\\4dc17136-06c6-400d-8063-d393170ae7cc_39880670-8e28-45e4-a5a1-4b553a718482_软件设计说明书样本.doc';
const OUT_DIR = path.join(ROOT, 'release');
const OUT_FILE = path.join(OUT_DIR, '汽车零部件数字设计平台 软件设计说明书.docx');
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

// 封面主标题：黑体 48pt 粗体 居中
function coverTitle(text) {
  return `<w:p><w:pPr><w:spacing w:line="324" w:lineRule="auto"/><w:jc w:val="center"/><w:rPr><w:rFonts w:hint="eastAsia" w:ascii="黑体" w:hAnsi="黑体" w:eastAsia="黑体" w:cs="黑体"/><w:b/><w:bCs/><w:sz w:val="48"/><w:szCs w:val="48"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:hint="eastAsia" w:ascii="黑体" w:hAnsi="黑体" w:eastAsia="黑体" w:cs="黑体"/><w:b/><w:bCs/><w:sz w:val="48"/><w:szCs w:val="48"/></w:rPr><w:t>${escapeXml(text)}</w:t></w:r></w:p>`;
}

// 封面副标题（小一点）：黑体 32pt 居中
function coverSub(text) {
  return `<w:p><w:pPr><w:spacing w:line="324" w:lineRule="auto"/><w:jc w:val="center"/><w:rPr><w:rFonts w:hint="eastAsia" w:ascii="黑体" w:hAnsi="黑体" w:eastAsia="黑体" w:cs="黑体"/><w:b/><w:bCs/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:hint="eastAsia" w:ascii="黑体" w:hAnsi="黑体" w:eastAsia="黑体" w:cs="黑体"/><w:b/><w:bCs/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr><w:t>${escapeXml(text)}</w:t></w:r></w:p>`;
}

// 空行（封面留白）
function blankLine() {
  return `<w:p><w:pPr><w:spacing w:line="324" w:lineRule="auto"/></w:pPr></w:p>`;
}

// Heading 1：style=2 + numId=1 ilvl=0 (1. xxx)
function h1(text) {
  return `<w:p><w:pPr><w:pStyle w:val="2"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr><w:spacing w:line="324" w:lineRule="auto"/></w:pPr><w:r><w:rPr><w:rFonts w:hint="eastAsia"/></w:rPr><w:t>${escapeXml(text)}</w:t></w:r></w:p>`;
}

// Heading 2：style=3 + numId=1 ilvl=1 (1.1 xxx)
function h2(text) {
  return `<w:p><w:pPr><w:pStyle w:val="3"/><w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr><w:spacing w:line="324" w:lineRule="auto"/></w:pPr><w:r><w:rPr><w:rFonts w:hint="eastAsia"/></w:rPr><w:t>${escapeXml(text)}</w:t></w:r></w:p>`;
}

// 正文（无样式，首行缩进 2 字符，16pt 宋体，line=324 auto）
function body(text, opts = {}) {
  const { indent = true, align = '', extraXml = '' } = opts;
  const indXml = indent ? '<w:ind w:firstLine="480"/>' : '';
  const jcXml = align ? `<w:jc w:val="${align}"/>` : '';
  const rPrXml = extraXml || '';
  const bodyAttr = /^\s/.test(text) ? ' xml:space="preserve"' : '';
  return `<w:p><w:pPr><w:spacing w:line="324" w:lineRule="auto"/>${indXml}${jcXml}<w:rPr><w:szCs w:val="32"/></w:rPr>${rPrXml}</w:pPr><w:r><w:rPr><w:rFonts w:hint="eastAsia"/><w:szCs w:val="32"/></w:rPr><w:t${bodyAttr}>${escapeXml(text)}</w:t></w:r></w:p>`;
}

// 图/表题注（居中，10.5pt）
function caption(text) {
  return `<w:p><w:pPr><w:spacing w:line="324" w:lineRule="auto"/><w:jc w:val="center"/><w:rPr><w:sz w:val="21"/><w:szCs w:val="21"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:hint="eastAsia"/><w:sz w:val="21"/><w:szCs w:val="21"/></w:rPr><w:t>${escapeXml(text)}</w:t></w:r></w:p>`;
}

// 列表项（style=11 List Paragraph，numId=2 → （1）单级编号 ）
function listItem(text) {
  return `<w:p><w:pPr><w:pStyle w:val="11"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr><w:spacing w:line="324" w:lineRule="auto"/></w:pPr><w:r><w:rPr><w:rFonts w:hint="eastAsia"/></w:rPr><w:t>${escapeXml(text)}</w:t></w:r></w:p>`;
}

// 带书签的首段落（保留模板原 _GoBack bookmark）
function bodyFirst(text) {
  return `<w:p><w:pPr><w:spacing w:line="324" w:lineRule="auto"/><w:ind w:firstLine="480"/><w:rPr><w:szCs w:val="32"/></w:rPr></w:pPr><w:bookmarkStart w:id="0" w:name="_GoBack"/><w:r><w:rPr><w:rFonts w:hint="eastAsia"/><w:szCs w:val="32"/></w:rPr><w:t>${escapeXml(text)}</w:t></w:r><w:bookmarkEnd w:id="0"/></w:p>`;
}

// PageBreak
const pageBreak = `<w:p><w:r><w:br w:type="page"/></w:r></w:p>`;

// 图片参数（EMU，1 英寸 = 914400 EMU）
const IMAGE_RID = 'rId100';
const IMAGE_MEDIA = 'media/image17.png';
const IMG_CX = 5200000;
const IMG_CY = 2221000;
const DIAGRAM_PNG = path.join(ROOT, 'release', '图2.1 软件设计模块图.png');

// 插图段落（居中）+ 图题
function imagePara(captionText) {
  const drawing = `<w:drawing xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${IMG_CX}" cy="${IMG_CY}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="1001" name="系统模块图" descr="${escapeXml(captionText)}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="1001" name="系统模块图"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${IMAGE_RID}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${IMG_CX}" cy="${IMG_CY}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>`;
  const picP = `<w:p><w:pPr><w:spacing w:before="120" w:line="240" w:lineRule="auto"/><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:sz w:val="21"/><w:szCs w:val="21"/></w:rPr>${drawing}</w:r></w:p>`;
  return picP + caption(captionText);
}

// ============ 正文内容 ============

// 封面 + 目录（简化版）+ 各章节
function buildBody() {
  const parts = [];

  // --- 封面（居中，上下留白）---
  parts.push(blankLine(), blankLine(), blankLine(), blankLine());
  parts.push(coverTitle(PRODUCT));
  parts.push(blankLine());
  parts.push(coverSub('软件设计说明书'));
  parts.push(blankLine(), blankLine(), blankLine());
  parts.push(coverSub(VERSION));
  parts.push(blankLine(), blankLine(), blankLine(), blankLine());
  parts.push(pageBreak);

  // --- 目录页（手工目录，模板样式 15/16 没用到，这里用 h1/h2 + 列表项）---
  parts.push(h1('目录'));
  const toc = [
    ['1', '引言'],
    ['1.1', '编写目的'],
    ['1.2', '背景'],
    ['2', '系统总体设计'],
    ['2.1', '软件模块设计'],
    ['2.2', '功能设计和描述'],
    ['2.3', '条件与限制'],
    ['3', '数据输入与前处理模块设计'],
    ['3.1', '程序描述'],
    ['3.2', '功能'],
    ['3.3', '输入项'],
    ['3.4', '算法'],
    ['4', '程序描述'],
    ['4.1', '程序概述与作用'],
    ['4.2', '功能'],
    ['4.3', '流体设计'],
    ['4.4', '结构设计'],
    ['4.5', 'NVH 设计'],
    ['5', '通用公式与计算器模块设计'],
    ['5.1', '程序描述'],
    ['5.2', '功能'],
    ['5.3', '输入项'],
    ['5.4', '输出项'],
    ['5.5', '算法'],
    ['6', '进气系统传递损失仿真模块设计'],
    ['6.1', '程序描述'],
    ['6.2', '功能'],
    ['6.3', '输入项'],
    ['6.4', '输出项'],
    ['6.5', '流程逻辑'],
    ['7', '消音器模块设计'],
    ['7.1', '程序描述'],
    ['7.2', '功能'],
    ['7.3', '输入项'],
    ['7.4', '输出项'],
    ['7.5', '算法'],
    ['8', '标定系统设计'],
    ['8.1', '程序描述'],
    ['8.2', '功能'],
    ['8.3', '性能'],
    ['8.4', '流程逻辑'],
    ['9', 'AI 优化与报告生成模块设计'],
    ['9.1', '程序描述'],
    ['9.2', '功能'],
    ['9.3', '输入项'],
    ['9.4', '输出项'],
    ['9.5', '算法'],
    ['10', '知识经验库模块设计'],
    ['10.1', '程序描述'],
    ['10.2', '功能'],
    ['10.3', '输入项'],
    ['10.4', '输出项'],
    ['10.5', '算法'],
    ['11', '材料库模块设计'],
    ['11.1', '程序描述'],
    ['11.2', '功能'],
    ['11.3', '输入项'],
    ['11.4', '输出项'],
    ['11.5', '算法'],
    ['12', '接口设计'],
    ['12.1', '内部接口'],
    ['12.2', '外部接口'],
    ['13', '出错设计'],
  ];
  for (const [num, title] of toc) {
    const isMain = !num.includes('.');
    parts.push(body(`${num}  ${title}`, { indent: false }));
  }
  parts.push(pageBreak);

  // ============ 1 引言 ============
  parts.push(h1('引言'));
  parts.push(h2('编写目的'));
  parts.push(bodyFirst('本文档为「汽车零部件数字设计平台」软件 V1.0.0 版本的详细设计说明书。目的是在概要设计说明书的基础上，对系统各功能模块的实现细节进行具体设计，为后续的编码实现、系统测试与维护提供依据。同时，本说明书也为软件著作权登记所需材料的一部分，有助于审查人员理解软件的技术结构与功能边界。'));

  parts.push(h2('背景'));
  parts.push(body('随着汽车工业向电动化、智能化方向快速发展，进气系统、消声器、标定等关键零部件的设计周期被不断压缩，NVH（噪声-振动-粗糙度）性能要求却持续提高。传统上依赖经验公式与手工 Excel 计算的"人脑 + Excel"模式在长期实践中暴露出显著短板，正在逼近能力天花板，已难以支撑新形势下高性能、高可靠性与快速迭代的设计需求。'));
  parts.push(body('当前行业内普遍存在三个核心痛点，制约着设计效率与设计质量的同步提升：'));
  parts.push(listItem('口径不一：同一工况下不同工程师的压降与噪声计算结果难以互认；公式分散在多个 Excel 表中，缺乏版本控制与审批流程，方案评审时缺少统一、可靠的量化依据。'));
  parts.push(listItem('数据分散：材料卡、试验报告、CAE 仿真报告散落在个人目录或部门共享盘中，字段命名不统一、来源与版本无法追溯；每次设计迭代都需要重复整理、重复试错，宝贵的历史数据难以形成有效积累。'));
  parts.push(listItem('依赖个人：校核判断深度依赖资深工程师的个人经验，年轻工程师难以快速上手；工程师岗位变动后，经验随人员流失而带走，知识沉淀困难、新人培养周期长。'));
  parts.push(body('上述问题的本质在于：设计知识长期以"人脑 + Excel"为载体，未能沉淀为可复用、可追溯、可验证的数字资产；方案设计阶段缺少快速、可靠的量化计算手段，大量问题被延迟到试制和试验阶段才暴露，导致返工成本居高不下。'));
  parts.push(body('为此，行业的转型方向正从"人脑 + Excel"的个体经验驱动，转向"平台 + 数据 + 知识"的组织能力驱动。建设一套"公式—计算—验证—数据"闭环的理论设计平台，在设计阶段即可量化评估，把"该算的、能算的"在方案阶段先算准，把仿真与试验留给关键环节的最终验证，正在成为提升零部件设计效率与质量的共识路径。'));
  parts.push(body('本平台正是在这一背景下立项建设的，目标是建成"公式内核 + 产品定义 + 数据资产 + 知识沉淀"四位一体的进气系统理论设计平台，着力打造三项关键能力：一数一源（材料、试验、CAE 数据统一建模，一处录入、全平台复用）、一键计算（11 类专业公式即选即用，覆盖声学、流体、热力学等领域，支持参数校验、灵敏度分析与计算书导出）、一链追溯（需求 → 参数 → 计算 → 证据 → 基线的全链路可追溯）。'));
  parts.push(body('平台采用 Electron + React 技术栈，以跨平台桌面应用形式交付，围绕 NVH 设计、流体设计、结构设计三大公共板块，内置计算器、进气系统传递损失仿真、赫姆霍兹消音器、标定引擎、AI 优化、知识经验库、材料库、报告生成等核心模块，支持设计数据的持久化存储与版本管理，为设计师提供一个统一、可靠、可追溯的数字化设计工作台。'));

  // ============ 2 系统总体设计 ============
  parts.push(h1('系统总体设计'));
  parts.push(h2('软件模块设计'));
  parts.push(body('软件整体采用分层架构，自上而下划分为表示层、业务逻辑层与数据层。表示层基于 React 18 构建交互式图形界面，业务逻辑层由 TypeScript 实现的计算器、公式引擎、仿真引擎、标定引擎与 AI 优化器构成，数据层通过 Electron 主进程读写本地 JSON 文件与 SQLite 数据库，实现设计项目、计算历史与用户配置的持久化。'));
  parts.push(body('在业务能力上，平台按学科领域划分为流体设计、结构设计、NVH 设计三大公共板块，共覆盖 11 个计算领域，领域导航栏按"全部领域 / 流体设计 / 结构设计 / NVH 设计"四级入口对计算模板进行筛选，具体划分详见第 4 章。'));
  parts.push(body('系统的核心模块包括：项目管理模块、数据输入模块、领域计算模块（流体设计、结构设计、NVH 设计）、计算器模块、标定系统模块、AI 优化模块、知识经验库模块、材料库模块、报告生成模块、设置模块。各模块之间通过统一的状态管理层进行数据交换，避免了模块间的直接耦合。'));
  parts.push(body('系统总体模块划分如图 2.1 所示：'));
  parts.push(imagePara('图2.1 系统模块图'));

  parts.push(h2('功能设计和描述'));
  parts.push(body('「汽车零部件数字设计平台」的主要功能包括以下几个方面：'));
  parts.push(listItem('流体设计计算：面向流阻性能，提供沿程阻力、局部阻力与系统压降—流量特性的计算，共 3 个计算领域，用于校核流通面积与压力损失。'));
  parts.push(listItem('结构设计计算：面向结构可靠性，提供强度与刚度校核、固有频率估算，共 2 个计算领域，并给出安全系数与轻量化建议。'));
  parts.push(listItem('NVH 设计计算：面向声学性能，提供传递损失、插入损失、共振消声、膨胀腔与穿孔管、吸声材料、壳体辐射与声腔模态等 6 个计算领域。'));
  parts.push(listItem('项目管理：创建、打开、保存设计项目；按参数类别组织输入数据；支持项目模板的导入与导出。'));
  parts.push(listItem('计算器：提供通用工程计算器，内置声学、流体、结构等多种常用公式，支持用户自定义公式。'));
  parts.push(listItem('进气系统传递损失仿真：根据用户输入的进气系统几何参数，计算各消音器元件的声学阻抗与整条进气系统的传递损失曲线。'));
  parts.push(listItem('赫姆霍兹消音器设计：给定目标消声频率与腔室体积，计算颈管截面积与长度；或反向根据结构参数预测消声性能。'));
  parts.push(listItem('标定系统：对进气系统进行多变量标定，基于实车或台架测试数据，通过迭代修正使仿真结果与实测结果逼近。'));
  parts.push(listItem('AI 优化：利用智能优化算法对消音器腔体体积、颈管长度等设计变量进行自动寻优，以满足设定的传递损失目标。'));
  parts.push(listItem('知识经验库：沉淀设计经验、校核规则、典型案例与失效模式，支持按产品、工况、关键词进行分类检索与关联推荐，使个体经验转化为可复用的组织知识资产。'));
  parts.push(listItem('材料库：统一管理材料牌号及其力学、声学、热物性参数，记录参数来源、测试标准与版本，支持试验数据拟合、多来源比对与 CAE 材料卡导出。'));
  parts.push(listItem('报告生成：将计算结果、图表与设计参数整合为可导出的 PDF 或 Word 格式的设计报告。'));

  parts.push(h2('条件与限制'));
  parts.push(body('运行本软件并完成一次完整的设计计算，需要满足以下条件，并受相应限制约束。'));

  parts.push(body('（1）运行环境', { indent: false }));
  parts.push(body('操作系统：Windows 10 及以上版本；macOS 10.15 及以上版本。'));
  parts.push(body('硬件：CPU 双核 1.6GHz 及以上；内存 4GB 及以上；可用磁盘空间 500MB 及以上。'));
  parts.push(body('依赖软件：无需预装任何运行时，安装包自带 Electron 运行环境。'));

  parts.push(body('（2）用户账号与注册', { indent: false }));
  parts.push(body('首次使用本软件需先注册账号。注册时需填写用户名、登录密码、所属单位、联系人与电子邮箱，其中用户名为唯一标识，注册后不可重复；密码长度不少于 8 位，且须同时包含字母与数字，系统对密码强度进行实时提示。'));
  parts.push(body('注册方式支持在线注册与离线注册两种：在线注册时软件将注册信息提交至许可服务器校验并返回授权；离线注册时软件根据本机生成的机器码导出注册申请文件，用户将申请文件交由管理员换取许可文件后导入激活。注册信息与许可均保存在本机，除校验所需的最小字段外不上传其他设计数据。'));
  parts.push(body('同一用户名不可重复注册；若注册信息不完整或用户名已存在，系统将提示"信息输入有误"或"该用户已存在"，并保留已填写内容以便修改。'));

  parts.push(body('（3）用户登录', { indent: false }));
  parts.push(body('启动软件后进入登录界面，用户输入用户名与密码进行身份校验。校验通过后进入系统首页，并自动加载该账号下的项目列表、个人配置与最近使用记录。'));
  parts.push(body('当用户未输入正确的账号和密码时，系统分别提示"无此用户"或"密码错误"；连续 5 次输入错误后，该账号将被临时锁定 10 分钟，锁定期间不允许再次尝试登录。'));
  parts.push(body('登录界面提供"记住用户名"与"自动登录"选项；登录状态具有时效性，长时间无操作后会话自动失效，需重新登录后方可继续保存与导出。'));

  parts.push(body('（4）使用限制', { indent: false }));
  parts.push(body('未登录状态下仅可浏览内置示例项目，不能新建、保存、导出项目，也不能调用材料库与知识经验库。'));
  parts.push(body('当前版本仅支持本地单机运行，未提供多用户并发协同的服务端功能；同一账号在同一时刻只允许在一个客户端登录，异地重复登录时先登录的会话将被强制下线。'));
  parts.push(body('公式库以已公开的工程公式和行业内成熟的经验公式为主，对于非常见结构的声学仿真结果仅作参考；AI 优化模块的收敛性与初值设置、变量边界密切相关，推荐在有经验的工程师指导下使用。'));

  parts.push(body('（5）用户退出', { indent: false }));
  parts.push(body('用户完成所有操作后，应通过"退出登录"菜单或关闭主窗口退出系统。退出前若存在未保存的项目，系统将弹出提示要求保存或放弃修改。'));
  parts.push(body('退出后系统清空内存中的会话数据与登录凭证，本机已保存的项目文件、材料库与知识库数据不受影响，下次登录后可继续使用。'));

  // ============ 3 数据输入与前处理模块设计 ============
  parts.push(h1('数据输入与前处理模块设计'));
  parts.push(h2('程序描述'));
  parts.push(body('数据输入模块是用户与系统交互的入口，负责接收、校验与组织用户输入的各类设计参数。模块以分类表单的形式呈现，每个参数字段包含名称、单位、取值范围与默认值说明。用户可在任意时刻修改参数，系统实时触发下游计算模块更新结果。'));

  parts.push(h2('功能'));
  parts.push(listItem('参数分类：按设计对象分为进气系统、消音器、赫姆霍兹、标定参数、优化目标等多个分组，每个分组内部支持折叠与展开。'));
  parts.push(listItem('输入校验：在参数变更时即时触发类型、范围、格式校验；异常值以红色高亮并给出友好提示。'));
  parts.push(listItem('单位换算：支持国际单位制与英制之间的自动换算，换算因子存储在独立的单位配置表中。'));
  parts.push(listItem('默认值与模板：用户可选择内置的设计模板快速填充一组推荐参数，也可将当前参数另存为模板复用。'));
  parts.push(listItem('参数注释：每个字段提供悬浮提示，给出参数的物理意义、典型取值与填写示例。'));

  parts.push(h2('输入项'));
  parts.push(body('表 3.1 主要输入参数分类'));
  parts.push(listItem('进气系统参数：进气管长度、进气管直径、空气滤清器类型、空滤后管参数、各消音器类型与位置。'));
  parts.push(listItem('赫姆霍兹消音器参数：目标消声频率、腔体体积、颈管截面积、颈管长度、温度、平均压力。'));
  parts.push(listItem('标定参数：循环工况、转速点、目标频率、迭代阈值、最大迭代次数。'));
  parts.push(listItem('优化参数：优化目标频段、设计变量上下界、群体规模、收敛判据。'));

  parts.push(h2('算法'));
  parts.push(body('模块对参数执行如下处理流程：'));
  parts.push(listItem('读取字段元信息（类型、单位、取值范围）。'));
  parts.push(listItem('解析用户输入字符串，进行类型转换与单位换算。'));
  parts.push(listItem('执行范围校验；失败则在字段上显示红色并记录日志。'));
  parts.push(listItem('将通过校验的参数写入全局状态仓库，触发下游计算模块订阅更新。'));

  // ============ 4 领域计算能力设计 ============
  parts.push(h1('程序描述'));
  parts.push(h2('程序概述与作用'));
  parts.push(body('汽车零部件数字设计平台是一款面向汽车进气系统及零部件正向设计的理论公式计算软件，版本号 V1.0.0。软件以 Electron 作为运行容器、React 作为界面框架，采用主进程与渲染进程分离的架构，安装后在本机独立运行，无需联网、无需预装数据库或其他运行时，设计数据与计算结果全部保存在本地。'));
  parts.push(body('软件的内容是产品的理论公式计算，按学科划分为流体设计、结构设计、NVH 设计三个领域，共封装 11 个计算公式：流体设计领域 3 个，为进气系统阻力设计、多孔介质性能拟合与压力修正；结构设计领域 2 个，为空气滤清器滤芯设计与橡胶进气软管全几何反算设计；NVH 设计领域 6 个，为进气系统传递损失设计、亥姆霍兹消音器、膨胀腔消音器、多腔穿孔消音器、四分之一波长管消音器与编织管消音器。每个公式均被封装为独立的公式单元并统一注册到公式中心，输入参数、输出结果与计算过程以统一的结构描述，界面、标定与优化模块都通过同一套接口调用，保证同一物理量在软件任何位置的计算口径完全一致。'));
  parts.push(body('软件的计算过程是双向的，这也是其核心作用所在。'));
  parts.push(body('方向一为由性能指标反算关键尺寸。用户给定产品的目标性能（如目标传递损失、允许压降、目标消声频率、滤芯面速限值等），软件按公式反解出满足该指标的核心关键尺寸，例如管径与流通面积、腔体长度与容积、穿孔孔径与穿孔率、滤芯过滤面积、软管壁厚与弯曲半径等，使设计人员不必依靠试凑即可得到一组可行的初始尺寸方案。'));
  parts.push(body('方向二为由关键尺寸正算性能。用户给定一组结构尺寸与工况参数，软件按同一套公式正算出产品性能，例如传递损失—频率曲线、系统压降、共振频率、滤芯阻力与流速分布等，用于对已有方案进行校核、对多组候选尺寸进行横向对比。'));
  parts.push(body('两个方向共用同一套公式与同一套参数模型，因此反算得到的尺寸可以直接送入正算复核，正算发现的偏差又可以回到反算中调整约束，形成“指标—尺寸—性能”的闭环。由此软件的作用可以概括为三点：其一，把产品性能指标直接映射为关键尺寸，减少凭经验反复试凑；其二，快速计算与对比多组设计方案，在方案阶段完成筛选，把问题暴露的时点从试制阶段前移；其三，把分散在个人表格中的理论公式与经验系数统一沉淀为组织级数字资产，计算过程可追溯、口径可复现，从而缩短产品研发周期、降低研发成本。'));
  parts.push(body('需要说明的是，软件不替代三维 CFD/FEA 仿真与台架试验，其定位是在方案设计阶段用理论公式把该算的、能算的先算准，为仿真与试验提供合理的初值与边界条件。'));

  parts.push(h2('功能'));
  parts.push(body('软件按学科领域划分为流体设计、结构设计、NVH 设计三大公共板块，共覆盖 11 个计算领域（流体设计 3 个、结构设计 2 个、NVH 设计 6 个）。三个板块共享同一套参数模型、材料库、公式中心与结果存储机制，仅在公式集、边界条件与结果呈现方式上有所差异，从而在同一工作台内同时支撑流阻性能、结构可靠性与声学性能三类设计任务。'));
  parts.push(body('系统提供“领域导航”侧边栏，以“全部领域 / 流体设计 / 结构设计 / NVH 设计”四个入口对计算模板进行筛选，每个入口右侧显示该领域下的计算模板数量，用户可快速进入目标领域的计算界面。三大板块之间可以互相引用数据：结构设计得到的板厚、腔体尺寸可直接作为 NVH 计算的几何输入；流体设计得到的流速、流量可作为声学计算的背景流条件。'));
  parts.push(body('软件的功能以 11 个理论公式为主体，按三个领域组织，每个公式页面同时提供正算与反算两种求解方式：正算即由关键尺寸算性能，反算即由性能指标算关键尺寸。计算结果可保存为计算记录、写入项目、导出设计计算书，也可作为标定与 AI 优化的目标输入。11 个公式的具体功能罗列如下。'));

  parts.push(body('（1）流体设计领域，共 3 个公式，面向进气系统的流阻性能与流动参数。'));
  parts.push(body('①进气系统阻力设计：正算时给定管路走向、各段管径、滤芯与消音器流通面积，逐段计算沿程阻力与局部阻力，得到系统总压降及压降—流量特性曲线；反算时给定允许压降与目标流量，反解出各段所需的最小流通面积与管径，输出压降贡献占比，用于定位阻力瓶颈。'));
  parts.push(body('②多孔介质性能拟合：由滤材、吸声材料的试验数据拟合 Darcy–Forchheimer 型的黏性阻力系数与惯性阻力系数，得到可直接用于压降计算与声学计算的材料流动参数，并给出拟合曲线与残差。'));
  parts.push(body('③压力修正：把试验台上测得的压降按温度、压力、密度换算到标准状态，消除不同试验条件带来的差异，使不同批次、不同试验台的流阻数据具备可比性。'));

  parts.push(body('（2）结构设计领域，共 2 个公式，面向零部件的几何尺寸设计。'));
  parts.push(body('④空气滤清器滤芯设计：正算时由滤芯尺寸与流量计算过滤面速、阻力与容尘能力；反算时由目标流量、允许面速与寿命要求反解出滤芯的过滤面积、褶数、褶高与外形尺寸，并输出质量估算。'));
  parts.push(body('⑤橡胶进气软管全几何反算设计：由装配空间、目标流量与弯曲要求反算软管的公称直径、壁厚、长度、弯曲半径与波纹参数等全几何尺寸；正算时由几何尺寸校核流速、压降与最小弯曲半径是否满足要求。'));

  parts.push(body('（3）NVH 设计领域，共 6 个公式，面向进气系统的消声性能设计。'));
  parts.push(body('⑥进气系统传递损失设计：正算时由整条进气系统的管段、消音元件与分支几何组装传递矩阵，逐频点计算传递损失曲线；反算时由目标频段与目标传递损失反推各消音元件的插入位置与尺寸组合。'));
  parts.push(body('⑦亥姆霍兹消音器：正算时由腔体容积、颈管长度与颈管直径计算共振频率与传递损失；反算时由目标消声频率反解出腔容积与颈管尺寸组合，并给出消声带宽与结构可行性校核。'));
  parts.push(body('⑧膨胀腔消音器：由扩张比、腔长与进出口管径计算传递损失随频率的变化；反算时由目标消声频段反解腔长与腔数，输出扩张比与插损预估。'));
  parts.push(body('⑨多腔穿孔消音器：按穿孔比声阻抗、端部修正与单腔耦合方程建立各腔传递矩阵并串联求解，得到传递损失曲线；反算时由目标传递损失反解腔数、各腔长度与穿孔参数。'));
  parts.push(body('⑩四分之一波长管消音器：由支管长度与管径计算中心频率与传递损失；反算时由目标消声频率直接反解支管长度与直径，输出消声频带宽度。'));
  parts.push(body('⑪编织管消音器：由孔隙度、壁厚、管径等壁面参数计算等效流阻率与复数波数，进而得到壁面路径传递损失与并联泄漏路径的合成传递损失；反算时由目标传递损失反解孔隙度与编织层参数。'));

  parts.push(body('（4）参数输入与前处理。为 11 个公式提供统一的参数录入、单位换算、取值范围校验与工况模板管理，支持常用工况的保存与复用，保证输入参数在进入计算前即符合公式的定义域要求。'));
  parts.push(body('（5）公式中心与通用计算器。按类别浏览与检索全部公式，查看公式的数学表达式、变量说明与单位；提供独立的图形化计算器界面，用户选定公式并输入参数后完成单点计算，输出结果值与计算过程，便于快速验算。'));
  parts.push(body('（6）标定与模型校准。以试验数据为目标，对公式中的经验系数与边界条件进行迭代标定，支持最小二乘、Nelder–Mead、粒子群与遗传算法等求解策略，输出标定后的参数组、残差分布与拟合优度，并保存为新的模型版本。'));
  parts.push(body('（7）方案寻优。以设计目标与约束条件为输入，对管径、腔长、穿孔率、滤芯面积等关键尺寸进行自动寻优，输出多组候选方案及其目标值对比，用于快速筛选设计方案。'));
  parts.push(body('（8）报告生成与导出。把输入参数、计算过程、结果曲线与结论按统一模板组织为设计计算书，支持导出为 Word、PDF、Excel 等格式，并可在报告中引用材料来源与知识条目。'));
  parts.push(body('（9）材料库与知识经验库。材料库以材料卡片记录参数来源、测试标准与版本，为公式提供可复现的材料参数；知识经验库沉淀设计经验、失效案例与判定准则，支持分类标签、全文检索与关联推荐。'));
  parts.push(body('（10）数据管理。包括试验报告、CAE 报告与 FMEA 条目的导入、检索与曲线提取，以及计算记录的保存、查询与项目归档，为标定、校核与知识沉淀提供数据来源。'));
  parts.push(body('（11）系统管理。提供账号注册与登录、退出登录、操作日志、本地数据备份与恢复等功能，保证软件的使用安全与数据可维护性。'));

  parts.push(h2('流体设计'));
  parts.push(body('流体设计板块面向进气系统的流阻性能，共包含 3 个公式，即进气系统阻力设计、多孔介质性能拟合与压力修正。该板块的作用是把允许压降这一性能指标映射为管径、流通面积等关键尺寸，同时把试验台上测得的流阻数据统一到可比的口径，为结构设计与 NVH 设计提供流动参数。'));
  parts.push(body('①进气系统阻力设计。沿程阻力按 Darcy–Weisbach 公式计算，摩擦因子由 Colebrook 方程迭代求解；局部阻力按突扩、突缩、弯头、三通、穿孔板、滤网等构件的阻力系数逐个计算后叠加。正算方向输出各段压降、系统总压降与压降—流量特性曲线；反算方向以允许压降与目标流量为输入，反解各段所需的最小流通面积与管径，并给出压降贡献占比，用于定位阻力瓶颈。'));
  parts.push(body('②多孔介质性能拟合。以滤材、吸声材料的试验数据为输入，拟合 Darcy–Forchheimer 型黏性阻力系数与惯性阻力系数，输出可供压降计算与声学计算直接调用的材料流动参数，并给出拟合曲线与残差，用于判断试验数据的可用性。'));
  parts.push(body('③压力修正。按理想气体状态方程，把试验工况（温度、压力、密度）下测得的压降换算到标准状态，输出修正后的压降值，消除不同试验条件造成的差异，使不同批次、不同试验台的流阻数据具备可比性。'));
  parts.push(body('输出项包括各段压降值、阻力系数表、压降贡献占比、压降—流量曲线、拟合曲线与标准状态压降，可直接写入设计计算书，也可作为 NVH 计算与标定计算的背景参数。'));

  parts.push(h2('结构设计'));
  parts.push(body('结构设计板块面向进气系统关键零部件的几何尺寸设计，共包含 2 个公式，即空气滤清器滤芯设计与橡胶进气软管全几何反算设计。该板块的作用是把流量、面速、装配空间等约束直接换算为可加工的几何尺寸，是“由性能指标定尺寸”这一设计思路最直接的体现。'));
  parts.push(body('④空气滤清器滤芯设计。正算方向由滤芯外形尺寸与流量计算过滤面速、阻力与容尘能力，用于校核现有滤芯是否满足要求；反算方向由目标流量、允许面速与寿命要求反解过滤面积，进而确定褶数、褶高与外形尺寸，并输出材料用量与质量估算。'));
  parts.push(body('⑤橡胶进气软管全几何反算设计。由装配空间、目标流量与弯曲要求反算软管的公称直径、壁厚、长度、弯曲半径与波纹参数等全几何尺寸；正算方向由给定几何校核流速、压降与最小弯曲半径，判断是否出现压扁、脱层等风险。'));
  parts.push(body('输出项包括滤芯过滤面积与外形尺寸表、面速与阻力值、软管全几何尺寸表、流速与压降校核结果、质量估算，可直接用于三维建模与图纸绘制。'));

  parts.push(h2('NVH 设计'));
  parts.push(body('NVH 设计板块是软件的声学核心，共包含 6 个公式，覆盖从单个消声元件到整条进气系统的消声特性。该板块的作用是由目标频段的目标消声量反算消声元件的尺寸组合，或由已有元件的尺寸正算传递损失曲线，用于判断方案能否在目标频段内达标。'));
  parts.push(body('⑥进气系统传递损失设计。基于一维平面波理论与四端网络传递矩阵，把直管段、扩张腔、穿孔元件、分支管等逐段组装为系统传递矩阵，逐频点计算整条进气系统的传递损失曲线；反算方向由目标频段与目标传递损失反推各消音元件的插入位置与尺寸组合。'));
  parts.push(body('⑦亥姆霍兹消音器。按共振频率公式由腔体容积、颈管长度与颈管直径计算共振频率，结合颈部辐射修正得到传递损失；反算方向由目标消声频率反解腔容积与颈管尺寸组合，并给出消声带宽与结构可行性校核。'));
  parts.push(body('⑧膨胀腔消音器。由扩张比、腔长与进出口管径计算传递损失随频率的变化，利用扩张腔传递损失的周期性选择腔长以覆盖目标频段；反算方向由目标消声频段反解腔长与腔数，输出扩张比与插入损失预估。'));
  parts.push(body('⑨多腔穿孔消音器。按穿孔比声阻抗、端部修正与单腔耦合方程建立各腔的传递矩阵并串联求解，得到多腔结构的传递损失曲线；反算方向由目标传递损失反解腔数、各腔长度与穿孔孔径、穿孔率等参数。'));
  parts.push(body('⑩四分之一波长管消音器。由支管长度与管径计算中心频率与传递损失，中心频率由四分之一波长关系确定；反算方向由目标消声频率直接反解支管长度与直径，输出消声频带宽度。'));
  parts.push(body('⑪编织管消音器。由孔隙度、壁厚、管径等壁面参数计算等效流阻率与复数波数，得到衰减系数与壁面路径传递损失，再与并联泄漏路径合成为总传递损失；反算方向由目标传递损失反解孔隙度与编织层参数。'));
  parts.push(body('输出项包括传递损失—频率曲线、中心频率或共振频率、目标频段达标情况判定以及多方案曲线叠加对比结果，可保存为计算记录或直接写入设计计算书。'));

  // ============ 5 通用公式与计算器模块设计 ============
  parts.push(h1('通用公式与计算器模块设计'));
  parts.push(h2('程序描述'));
  parts.push(body('计算器模块为系统内所有公式的底层实现提供统一的调用接口，同时暴露一个独立的图形化计算器界面供用户单独使用。模块将每个公式封装为一个独立的函数单元，接受结构化的参数对象，返回单一数值或数组结果。公式单元按类别注册到公式中心，便于动态发现与调用。'));

  parts.push(h2('功能'));
  parts.push(listItem('常用公式库：内置声学、流体力学、热力学、材料参数等 200+ 工程公式，涵盖进气系统设计中出现的绝大多数计算需求。'));
  parts.push(listItem('公式注册中心：以注册表的形式维护公式元信息，包括公式名、参数列表、单位、数学表达式与适用条件，支持运行时动态加载。'));
  parts.push(listItem('表达式求值器：对用户自定义的数学表达式提供安全的沙箱求值环境，支持 +、-、*、/、幂、对数、三角函数等运算符及自定义参数名。'));
  parts.push(listItem('计算历史：记录每次计算的输入、输出与时间戳，支持回看、复制、清空。'));

  parts.push(h2('输入项'));
  parts.push(body('计算器输入由公式名与参数键值对构成。参数类型支持标量、一维数组与二维矩阵；参数值既可以是字面量，也可以引用同项目中其它字段的计算结果。'));

  parts.push(h2('输出项'));
  parts.push(listItem('标量结果：直接显示在计算器面板上，保留用户指定的有效数字位数（默认 4 位）。'));
  parts.push(listItem('数组结果：以表格形式展示，支持复制到剪贴板或导出为 CSV。'));
  parts.push(listItem('错误信息：当公式求值失败时，返回包含错误代码、错误描述与定位信息的结构化对象。'));

  parts.push(h2('算法'));
  parts.push(body('公式求值遵循如下顺序：参数绑定 → 单位换算 → 合法性校验 → 表达式求值 → 结果格式化。对于包含中间变量的复合公式，求值器会自动按拓扑排序执行，确保每个子公式在依赖就绪后才被调用。'));

  // ============ 5 进气系统传递损失仿真模块设计 ============
  parts.push(h1('进气系统传递损失仿真模块设计'));
  parts.push(h2('程序描述'));
  parts.push(body('进气系统传递损失模块是系统中体量最大的计算引擎，负责根据用户给定的进气系统结构（由进气管、空气滤清器、空滤后管、赫姆霍兹消音器、膨胀腔、连接管等元件串联或并联组成），在指定的频率范围内逐频点组装声学传递矩阵，并计算整体的传递损失 TL(f)。模块核心为一维平面波声学模型，对每个元件建立 [2×2] 传递矩阵，沿流向依次相乘后由入口和出口阻抗边界条件求解传递损失。'));

  parts.push(h2('功能'));
  parts.push(listItem('多元件建模：支持直管、突扩、突缩、弯折、支管、赫姆霍兹消音器、膨胀腔、穿孔管、空气滤清器等十数种元件类型。'));
  parts.push(listItem('频率扫描：按用户指定的起始频率、截止频率与分辨率，在整个频带内逐频点计算 TL。'));
  parts.push(listItem('图表输出：以折线图方式绘制 TL–频率曲线，支持标注目标消声频段、显示局部放大。'));
  parts.push(listItem('结果比对：支持在同一坐标系中叠加多条设计方案的 TL 曲线，便于对比择优。'));

  parts.push(h2('输入项'));
  parts.push(listItem('全局参数：频率范围、频率分辨率、空气温度、空气平均压力、特征阻抗 c₀、密度 ρ₀。'));
  parts.push(listItem('入口边界条件：入口类型（刚性壁面 / 开口端 / 接后续管路）与对应反射系数。'));
  parts.push(listItem('出口边界条件：出口类型与对应阻抗边界。'));
  parts.push(listItem('元件级参数：每个元件的几何参数（长度、直径、截面积、腔体体积、颈管参数、穿孔率等）及在系统中的位置顺序。'));

  parts.push(h2('输出项'));
  parts.push(listItem('传递损失数组 TL[Hz]：以频率为索引的一维数组，单位为 dB。'));
  parts.push(listItem('元件级结果：各元件在各频点的传递矩阵、反射系数与阻抗，便于定位瓶颈。'));
  parts.push(listItem('关键指标：峰值频率、3dB 带宽、指定频段平均插入损失、整体加权声压级。'));

  parts.push(h2('流程逻辑'));
  parts.push(body('计算按如下步骤进行：'));
  parts.push(listItem('初始化频点列表：fᵢ = f_start + i · Δf，i = 0,1,...,N-1。'));
  parts.push(listItem('对每个频点 fᵢ，计算波数 k = 2πf / c₀。'));
  parts.push(listItem('依次为每个元件组装传递矩阵 Tⱼ(k)。'));
  parts.push(listItem('整体矩阵 T = T₁ · T₂ · … · Tₙ。'));
  parts.push(listItem('结合入口、出口边界条件计算传递损失 TL(k) = 20·log₁₀(|T₁₁ + T₁₂/ρ₀c + ρ₀c·T₂₁ + T₂₂| / 2)。'));
  parts.push(listItem('将结果数组写入全局状态，由图表组件订阅并渲染。'));

  // ============ 6 消音器模块设计 ============
  parts.push(h1('消音器模块设计'));
  parts.push(h2('程序描述'));
  parts.push(body('消音器模块提供两种经典消音器的正向与反向设计：赫姆霍兹共振消音器和膨胀腔消音器。模块与进气系统传递损失模块共享同一套频点扫描与传递矩阵基础设施，对单独的消音器结构既能给出自身的 TL 曲线，也能作为子元件嵌入到整条进气系统中联合求解。'));

  parts.push(h2('功能'));
  parts.push(listItem('赫姆霍兹设计：正向模式（由几何参数预测共振频率与 TL 曲线）和反向模式（给定目标频率，求解腔体体积或颈管长度）。'));
  parts.push(listItem('膨胀腔设计：单腔、双腔、多腔串联膨胀腔的 TL 计算与几何参数推荐。'));
  parts.push(listItem('结构耦合：当消音器作为子元件嵌入进气系统时，自动与上下游管道阻抗匹配。'));

  parts.push(h2('输入项'));
  parts.push(listItem('赫姆霍兹：腔体体积 V、颈管截面积 S、颈管长度 L、穿孔板阻尼系数、温度、平均压力。'));
  parts.push(listItem('膨胀腔：腔长 Lᵢ、腔截面积 Sᵢ、连接管长度与截面积、腔内穿孔参数。'));

  parts.push(h2('输出项'));
  parts.push(listItem('赫姆霍兹：共振频率 f₀ = (c₀ / 2π)·√(S / (L·V))，以及共振带宽内的 TL 曲线。'));
  parts.push(listItem('膨胀腔：基于传递矩阵法得到的 TL–频率曲线与各阶固有频率。'));

  parts.push(h2('算法'));
  parts.push(body('赫姆霍兹消音器采用经典公式结合修正项：对短颈管引入端部效应修正 L_eff = L + α·√S；对穿孔颈管引入穿孔板声阻抗；腔体内存在阻尼时，在共振频率附近引入品质因数 Q 来刻画峰宽。膨胀腔则严格按照一维平面波理论组装 [2×2] 传递矩阵，考虑截面突变处的局部化附加长度。'));

  // ============ 7 标定系统设计 ============
  parts.push(h1('标定系统设计'));
  parts.push(h2('程序描述'));
  parts.push(body('标定系统负责将仿真模型与实测数据进行对齐。用户导入实车或台架测得的声压级频谱、峰值频率或插入损失目标，系统在可选的设计变量集合上执行迭代求解，给出能使仿真结果与目标最佳匹配的参数组合。'));

  parts.push(h2('功能'));
  parts.push(listItem('标定目标配置：用户可以指定目标频段、目标曲线、权重函数与允许偏差。'));
  parts.push(listItem('标定变量选择：在系统识别出的候选参数（如腔体体积、颈管长度、连接管直径等）中勾选参与标定的变量，并给出各自的上、下界。'));
  parts.push(listItem('迭代监控：实时显示当前迭代、目标函数值、变量值与历史最优解。'));
  parts.push(listItem('结果比对：标定前后的仿真曲线与实测曲线同屏展示，直观评估改进效果。'));

  parts.push(h2('性能'));
  parts.push(body('在一般规模的标定任务（5 个设计变量、200 个频点）下，单次完整标定在普通笔记本电脑上可在一分钟内完成。标定收敛判据支持目标函数阈值、连续若干次无改进、以及最大迭代次数三种方式的或逻辑组合。'));

  parts.push(h2('流程逻辑'));
  parts.push(body('标定迭代流程：初始化候选解种群 → 对每个候选解调用仿真模块计算 TL → 与目标曲线比较得到目标函数值 → 根据目标函数值更新候选解（具体更新规则由所选算法决定，如 Nelder–Mead、PSO、GA 等） → 判断收敛 → 若未收敛则进入下一轮，否则输出最优解。'));

  // ============ 8 AI 优化与报告生成模块设计 ============
  parts.push(h1('AI 优化与报告生成模块设计'));
  parts.push(h2('程序描述'));
  parts.push(body('AI 优化模块以进气系统传递损失引擎为目标函数，集成多种智能优化算法（粒子群、遗传算法、梯度下降、贝叶斯优化等），在指定的设计变量空间内自动搜索满足消声目标的最优结构参数。报告生成模块则将项目中的所有输入、输出与图表汇总为一份结构化的设计报告。'));

  parts.push(h2('功能'));
  parts.push(listItem('多目标优化：支持同时对多个频段或多个指标进行加权优化，Pareto 前沿以散点图呈现供用户权衡。'));
  parts.push(listItem('约束处理：对不满足工程可行性约束（如颈管过短、腔体体积超限）的候选解施加惩罚函数。'));
  parts.push(listItem('报告模板：内置工程报告模板，封面、目录、章节结构可自定义，结果图表自动嵌入对应位置。'));
  parts.push(listItem('导出：支持导出为 PDF、Word 或 Markdown 格式；支持复制单张图表到剪贴板。'));

  parts.push(h2('输入项'));
  parts.push(listItem('优化目标：目标频带、目标 TL 最小值、权重分配。'));
  parts.push(listItem('设计变量：变量名、下界、上界、初始值。'));
  parts.push(listItem('算法参数：群体规模、最大迭代次数、惯性权重、学习因子等。'));

  parts.push(h2('输出项'));
  parts.push(listItem('最优解：使目标函数取得最小值（或 Pareto 最优）的变量值集合。'));
  parts.push(listItem('收敛曲线：目标函数值随迭代次数变化的折线图。'));
  parts.push(listItem('对比曲线：优化前与优化后的 TL 曲线叠加图。'));
  parts.push(listItem('设计报告：包含封面、目录、输入参数、计算结果、图表、结论与附录的完整文档。'));

  parts.push(h2('算法'));
  parts.push(body('以粒子群算法为例：每个粒子代表一个候选设计方案，粒子位置 xᵢ ∈ ℝⁿ，速度 vᵢ ∈ ℝⁿ。每轮迭代根据当前最优个体 p_best 与群体全局最优 g_best 更新粒子速度与位置，直到满足收敛条件。目标函数一般定义为加权残差 J = Σ wₖ·(TL_sim(fₖ) − TL_target(fₖ))²，其中 wₖ 为各频点权重。'));

  // ============ 9 知识经验库模块设计 ============
  parts.push(h1('知识经验库模块设计'));
  parts.push(h2('程序描述'));
  parts.push(body('知识经验库模块用于将设计过程中形成的经验、判断规则与典型案例沉淀为结构化、可检索、可复用的组织知识资产，解决"经验随人员流失而带走"的问题。模块以知识条目为基本单元，每条知识包含标题、分类、适用产品与工况、关键词、正文描述、关联公式、关联项目以及附件（图纸、报告、照片）等要素。所有条目统一入库，按产品平台、零部件类别、失效模式、设计阶段等维度建立多级分类树，并支持自由标签形成交叉索引。'));
  parts.push(body('模块在设计流程的多个节点被调用：参数输入阶段为用户推荐同类产品的常用取值区间；计算完成后提示历史上出现过的典型偏差与处置方式；方案评审阶段自动汇总相关的校核规则与失效案例，使校核判断不再依赖个别资深工程师的个人记忆。'));

  parts.push(h2('功能'));
  parts.push(listItem('条目管理：新增、编辑、删除、归档知识条目；支持富文本正文、表格、图片与附件；支持从项目一键提炼经验形成条目。'));
  parts.push(listItem('分类与标签：内置产品平台 / 零部件类别 / 失效模式 / 设计阶段四维分类树，配合自由标签实现多角度归类。'));
  parts.push(listItem('全文检索：对标题、正文、标签、附件名称建立倒排索引，支持关键词、短语与多条件组合检索，结果按相关度排序。'));
  parts.push(listItem('关联推荐：根据当前项目所选的零部件类型、工况参数与计算指标，自动推送相似案例、校核要点与历史偏差记录。'));
  parts.push(listItem('版本与审核：条目修改保留历史版本，可对比差异并回滚；重要条目需经审核人确认后方可标记为"已发布"，避免错误经验扩散。'));
  parts.push(listItem('权限与共享：按角色控制条目的可见、可编辑范围；支持把条目导出为知识手册供离线查阅。'));

  parts.push(h2('输入项'));
  parts.push(body('知识条目的输入由元数据与正文两部分构成：'));
  parts.push(listItem('元数据：标题、分类路径、标签、适用产品、适用工况范围、设计阶段、关键词、编制人、审核人、生效日期。'));
  parts.push(listItem('正文：经验描述、判断依据、推荐做法、注意事项、参考标准条款号。'));
  parts.push(listItem('关联关系：关联公式编号、关联项目编号、关联材料牌号、关联失效模式编码。'));
  parts.push(listItem('附件：图纸、试验报告、仿真截图、现场照片等，单条上限 50MB。'));

  parts.push(h2('输出项'));
  parts.push(listItem('检索结果列表：按相关度排序，含标题、摘要片段、命中高亮、分类路径与更新时间。'));
  parts.push(listItem('知识详情：完整正文、关联条目、引用次数与历史版本。'));
  parts.push(listItem('推荐清单：与当前设计上下文匹配度最高的若干条目，按匹配分值降序排列。'));
  parts.push(listItem('引用记录：记录某条目被哪些项目引用，用于评估知识的实际使用价值。'));
  parts.push(listItem('导出文件：知识手册（Word/PDF）、条目清单（CSV）。'));

  parts.push(h2('算法'));
  parts.push(body('检索与推荐采用如下处理流程：'));
  parts.push(listItem('文本预处理：对标题与正文执行中文分词，去除停用词，生成词项集合。'));
  parts.push(listItem('索引构建：以"词项 → 条目编号列表"的形式建立倒排索引，并记录词频与位置信息。'));
  parts.push(listItem('相关度计算：采用 BM25 算法计算查询与条目的相关度得分，并对标题命中、标签命中给予权重加成。'));
  parts.push(listItem('上下文推荐：将当前项目的零部件类型、工况参数离散化为特征向量，与条目元数据特征计算余弦相似度，取相似度最高的前 N 条作为推荐结果。'));
  parts.push(listItem('排序与去重：合并检索得分与推荐得分，去除重复与已归档条目后输出。'));

  // ============ 10 材料库模块设计 ============
  parts.push(h1('材料库模块设计'));
  parts.push(h2('程序描述'));
  parts.push(body('材料库模块负责统一管理系统中所用材料的牌号信息与物性参数。传统设计流程中材料卡分散在个人 Excel 或供应商资料中，同一牌号在不同项目里取值不一致，是造成"口径不一"的主要原因之一。本模块以"一数一源"为原则，对每种材料建立唯一的材料卡片，记录其力学性能、声学性能、热物性以及每项参数的来源、测试标准、试验条件与版本，供计算器、传递损失、消音器、标定等模块统一调用。'));
  parts.push(body('模块与知识经验库联动：材料卡片可挂接相关的选材经验与失效案例；与项目模块联动：设计项目引用材料时记录引用时的参数版本，保证历史项目的计算结果可复现。'));

  parts.push(h2('功能'));
  parts.push(listItem('材料卡片管理：按牌号、标准、供应商建立材料卡片；支持新增、复制、停用与归档。'));
  parts.push(listItem('参数分类维护：力学参数（弹性模量、泊松比、屈服强度、抗拉强度）、声学参数（密度、声速、流阻率、孔隙率、阻尼损耗因子）、热物性（热导率、比热容、线膨胀系数）分类录入。'));
  parts.push(listItem('来源与版本追溯：每项参数标注数据来源类型（标准手册 / 供应商数据 / 自测试验 / 仿真反演）、测试标准代号、试验条件与版本号，历史版本可查可回滚。'));
  parts.push(listItem('试验数据拟合：支持导入试验原始数据（CSV），按指定模型拟合得到参数曲线，并给出拟合优度。'));
  parts.push(listItem('多来源比对：同一牌号下可并列展示不同来源的取值，自动计算偏差百分比并高亮超差项，辅助设计人员判断取舍。'));
  parts.push(listItem('温度插值：对温度相关参数按线性或样条插值，给出任意工作温度下的参数值。'));
  parts.push(listItem('导出与对接：导出 CAE 材料卡（文本格式）、参数表（CSV/Excel）；支持一键应用到当前项目。'));

  parts.push(h2('输入项'));
  parts.push(body('材料库的输入项分为材料基本信息与物性参数两组：'));
  parts.push(listItem('基本信息：材料牌号、材料类别（金属 / 塑料 / 橡胶 / 复合材料 / 吸声棉）、执行标准、供应商、适用部位、备注。'));
  parts.push(listItem('力学参数：密度 ρ、弹性模量 E、泊松比 ν、屈服强度 σs、抗拉强度 σb，及其测试标准与试验温度。'));
  parts.push(listItem('声学参数：声速 c、流阻率 σ、孔隙率 φ、厚度 t、阻尼损耗因子 η，适用于吸声材料与多孔材料。'));
  parts.push(listItem('热物性：热导率 λ、比热容 cp、线膨胀系数 α，及其随温度变化的曲线数据点。'));
  parts.push(listItem('试验数据：频率-吸声系数曲线、频率-损耗因子曲线、应力-应变曲线等原始数据文件。'));

  parts.push(h2('输出项'));
  parts.push(listItem('材料卡片：结构化的材料参数汇总视图，可直接打印或导出。'));
  parts.push(listItem('参数曲线：随频率或温度变化的物性曲线，以图表形式展示。'));
  parts.push(listItem('比对报告：多来源参数偏差表与超差提示。'));
  parts.push(listItem('导出文件：CAE 材料卡（.txt / .inp 片段）、参数表（CSV）、材料清单（Excel）。'));

  parts.push(h2('算法'));
  parts.push(body('材料库的核心计算包括三部分：'));
  parts.push(listItem('曲线拟合：对试验数据采用最小二乘法拟合，吸声系数曲线默认采用 Delany–Bazley 经验模型，阻尼曲线采用分数阶导数模型，输出拟合参数与决定系数 R²。'));
  parts.push(listItem('温度插值：对离散温度点上的参数值，默认采用分段线性插值；当数据点不少于 5 个且用户选择高精度模式时，改用三次样条插值，并对插值区间外的查询给出外推告警。'));
  parts.push(listItem('不确定度评定：对同一参数的多来源取值，按 A 类评定计算标准差与变异系数，当变异系数超过设定阈值（默认 10%）时判定为"需人工确认"，并在界面上以醒目颜色提示。'));

  // ============ 11 接口设计 ============
  parts.push(h1('接口设计'));
  parts.push(h2('内部接口'));
  parts.push(body('系统内部模块间的数据交换以结构化的 TypeScript 接口对象进行。每个模块对外暴露一组输入/输出接口：'));
  parts.push(listItem('数据输入模块 → 计算器 / 传递损失模块：传递统一的 ProjectParameters 对象，包含所有经校验后的参数值。'));
  parts.push(listItem('计算器模块 → 传递损失模块 / 消音器模块：提供公式中心接口，模块可按公式名查询与调用。'));
  parts.push(listItem('传递损失模块 → 标定模块 / AI 优化模块：提供 TL(f) 结果数组与元件级结果，作为目标函数的评价依据。'));
  parts.push(listItem('材料库模块 → 计算器 / 传递损失 / 消音器模块：按牌号提供 MaterialCard 对象，包含物性参数、适用温度与参数版本号。'));
  parts.push(listItem('知识经验库模块 → 数据输入 / 标定模块：提供 KnowledgeQuery 接口，按上下文特征返回推荐条目清单与校核要点。'));
  parts.push(listItem('标定模块 / AI 优化模块 → 项目管理模块：将最优解写回参数仓库，触发界面更新。'));

  parts.push(h2('外部接口'));
  parts.push(listItem('文件系统接口：项目文件以 JSON 格式存储在用户指定路径，含输入、输出、历史与元数据；材料库与知识库各自独立成库文件，便于单独备份与迁移。'));
  parts.push(listItem('剪贴板接口：结果表格与图表支持复制到系统剪贴板，供其它工程软件使用。'));
  parts.push(listItem('导入接口：支持从 CSV / Excel 批量导入材料参数与试验数据，导入前进行字段映射校验并生成导入预检报告。'));
  parts.push(listItem('导出接口：PDF 基于 Electron + html2canvas 渲染，Word 由 docx.js 生成，CSV 通过 Node.js 标准库写入，CAE 材料卡按目标求解器的文本格式输出。'));

  // ============ 12 出错设计 ============
  parts.push(h1('出错设计'));
  parts.push(h2('程序错误分类'));
  parts.push(body('系统错误分为三类：输入校验错误、计算引擎错误与运行时错误。'));
  parts.push(listItem('输入校验错误：字段未填写、类型错误、超出取值范围、单位不匹配。系统在对应字段上即时高亮并给出中文说明，禁止触发后续计算。'));
  parts.push(listItem('计算引擎错误：矩阵奇异导致无逆、频点超出有效范围、传递矩阵乘积异常。系统弹出对话框显示错误位置与建议操作，同时在日志文件中记录完整堆栈。'));
  parts.push(listItem('运行时错误：磁盘空间不足、文件读写失败、导出模板缺失。系统提示用户选择新的保存路径或恢复默认模板。'));

  parts.push(h2('恢复策略'));
  parts.push(listItem('自动保存：项目文件每 30 秒自动保存一次，发生崩溃后重开时会提示用户恢复最近一次自动保存的版本。'));
  parts.push(listItem('日志记录：所有错误以结构化日志写入 application.log，支持在设置页开启详细调试级别。'));
  parts.push(listItem('用户反馈：设置页提供反馈入口，用户可一键打包日志、版本号与系统信息上传给开发团队。'));

  return parts.join('');
}

// ============ 主流程 ============
async function main() {
  console.log('=== 按模板生成软件设计说明书 ===');
  console.log('模板：' + TEMPLATE);

  const buf = fs.readFileSync(TEMPLATE);
  const zip = await JSZip.loadAsync(buf);

  // 读取原始 document.xml
  const origDoc = await zip.file('word/document.xml').async('string');

  // 找出 <w:body ...> 与 <w:sectPr ...> 之间的区间（sectPr 保留）
  const bodyStartMatch = origDoc.match(/<w:body\b[^>]*>/);
  const sectPrMatch = origDoc.match(/<w:sectPr\b/);
  const closeBodyMatch = origDoc.match(/<\/w:body>/);
  if (!bodyStartMatch || !sectPrMatch || !closeBodyMatch) {
    throw new Error('模板 document.xml 未找到必要标签');
  }

  const openTag = bodyStartMatch[0];
  const before = origDoc.slice(0, bodyStartMatch.index + openTag.length);
  const after = origDoc.slice(sectPrMatch.index); // 从 sectPr 开始原样保留到文档末尾

  // 新内容
  const newBodyContent = buildBody();
  const newDoc = before + '\n' + newBodyContent + '\n' + after;

  zip.file('word/document.xml', newDoc);

  // ---- 嵌入模块图 ----
  if (!fs.existsSync(DIAGRAM_PNG)) {
    throw new Error('模块图不存在，请先运行：python scripts/gen-module-diagram.py');
  }
  zip.file('word/' + IMAGE_MEDIA, fs.readFileSync(DIAGRAM_PNG));

  // 关系表
  const relsXml = await zip.file('word/_rels/document.xml.rels').async('string');
  if (!relsXml.includes(IMAGE_RID)) {
    const newRel = `<Relationship Id="${IMAGE_RID}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${IMAGE_MEDIA}"/>`;
    zip.file(
      'word/_rels/document.xml.rels',
      relsXml.replace('</Relationships>', newRel + '</Relationships>'),
    );
  }

  // 内容类型
  const ctXml = await zip.file('[Content_Types].xml').async('string');
  if (!/Extension="png"/i.test(ctXml)) {
    zip.file(
      '[Content_Types].xml',
      ctXml.replace(
        '</Types>',
        '<Default Extension="png" ContentType="image/png"/></Types>',
      ),
    );
  }

  // 输出
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const outBuf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  let finalPath = OUT_FILE;
  for (let i = 0; i < 20; i++) {
    try {
      fs.writeFileSync(finalPath, outBuf);
      if (finalPath !== OUT_FILE) {
        console.log('⚠ 原文件被占用（可能已在 Word 中打开），已另存为：' + finalPath);
      }
      break;
    } catch (e) {
      if ((e.code === 'EBUSY' || e.code === 'EPERM') && i < 19) {
        finalPath = OUT_FILE.replace(/\.docx$/, ` (${i + 1}).docx`);
        continue;
      }
      throw e;
    }
  }

  const sizeKB = Math.round(outBuf.length / 1024);
  console.log('');
  console.log('✅ 生成完成');
  console.log('   文件：' + finalPath);
  console.log('   大小：' + sizeKB + ' KB');
  console.log('');
  console.log('   软件：' + PRODUCT + ' ' + VERSION);
  console.log('   格式：严格跟随模板（A4，宋体 16pt 正文，黑体 封面）');
  console.log('   章节：13 章 + 目录 + 封面');
}

main().catch((e) => {
  console.error('❌ 生成失败：', e);
  process.exit(1);
});
