import { Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import { api, type CtrUser, type HistoryEntry, type Project } from './api';
import { getFormula } from './formula/registry';
import { recordRecent } from './formula/library';
import type { FormulaSpec } from './formula/types';
import { BRAND } from './branding';
import { IS_STANDARD } from './edition';
import { setActiveWovenTubeCalib } from './domains/acoustics/wovenTubeSilencer';
import { setActiveHelmholtzCalib } from './domains/acoustics/helmholtzMuffler';
import { paramsToHelmholtzCalib } from './ai/calibration/adapters/helmholtz';
import { clearUnsaved, isUnsaved, runSaveHandler } from './unsaved';
// 登录页保持同步加载（首屏必须立即可用）；其余页面统一懒加载，见 pages/lazyPages.tsx
import { LoginPage } from './pages/LoginPage';
import {
  AiOptimizePage,
  CaeReportsPage,
  CaeSearchPage,
  CalculatorPage,
  ComparePanel,
  DatabasePage,
  FmeaImportPage,
  FmeaSearchPage,
  HistoryPage,
  HomePage,
  KbeDocImportPage,
  KbeDocSearchPage,
  LabPage,
  LibraryPage,
  MaterialsImportPage,
  MaterialsSearchPage,
  PageLoading,
  ProductLibraryPage,
  ProjectCheckPage,
  ProjectsPage,
  SettingsPage,
  TestReportsPage,
  TestsSearchPage,
  TheoryImportPage,
  TheorySearchPage,
  TrainingImportPage,
  TrainingSearchPage,
} from './pages/lazyPages';

type Page = 'home' | 'projects' | 'library' | 'calc' | 'history' | 'projectCheck' | 'testsImport' | 'testsSearch' | 'lab' | 'caeImport' | 'caeSearch' | 'materialImport' | 'materialSearch' | 'fmeaImport' | 'fmeaSearch' | 'trainingImport' | 'trainingSearch' | 'theoryImport' | 'theorySearch' | 'productLib' | 'kbeStdImport' | 'kbeStdSearch' | 'kbeGdImport' | 'kbeGdSearch' | 'kbeLlImport' | 'kbeLlSearch' | 'kbePtImport' | 'kbePtSearch' | 'db' | 'compare' | 'aiOptimize' | 'settings';

interface NavLeaf { key: Page; label: string; icon?: string }
/** 分组可嵌套：如「产品验证」下的「试验报告」子分组 */
interface NavGroup { key: string; label: string; icon: string; children: Array<NavLeaf | NavGroup> }
type NavItem = NavGroup | NavLeaf;

const NAV: NavItem[] = [
  { key: 'home', label: '工作台', icon: '⌂' },
  { key: 'projects', label: '项目管理', icon: '▤' },
  {
    key: 'theory',
    label: '产品理论设计',
    icon: '✎',
    children: [
      { key: 'library', label: '公式库', icon: '∑' },
      { key: 'history', label: '计算记录', icon: '≡' },
      { key: 'projectCheck', label: '项目校核包', icon: '✓' },
    ],
  },
  {
    key: 'validation',
    label: '产品验证',
    icon: '✓',
    children: [
      {
        key: 'reports',
        label: '试验报告',
        icon: '⚗',
        children: [
          { key: 'testsImport', label: '试验报告导入', icon: '⇪' },
          { key: 'testsSearch', label: '试验报告检索', icon: '🔍' },
          { key: 'lab', label: '数据入库与校准', icon: '🧪' },
        ],
      },
      { key: 'virtualValidation', label: '虚拟验证', icon: '◈',
        children: [
          { key: 'caeImport', label: 'CAE报告导入', icon: '⇪' },
          { key: 'caeSearch', label: 'CAE报告检索', icon: '🔍' },
        ],
      },
    ],
  },
  { key: 'db', label: '产品数据库', icon: '🗄' },
  {
    key: 'material',
    label: '材料库',
    icon: '◫',
    children: [
      { key: 'materialImport', label: '材料数据导入', icon: '⇪' },
      { key: 'materialSearch', label: '材料检索', icon: '🔍' },
    ],
  },
  {
    key: 'kbeGroup',
    label: '知识经验库',
    icon: '📚',
    children: [
      {
        key: 'theory',
        label: '知识理论',
        icon: '📖',
        children: [
          { key: 'theoryImport', label: '知识理论导入', icon: '⇪' },
          { key: 'theorySearch', label: '知识理论检索', icon: '🔍' },
          { key: 'productLib', label: '产品定义库', icon: '📦' },
        ],
      },
      {
        key: 'kbeStandards',
        label: '标准&规范',
        icon: '📘',
        children: [
          { key: 'kbeStdImport', label: '标准资料导入', icon: '⇪' },
          { key: 'kbeStdSearch', label: '标准资料检索', icon: '🔍' },
        ],
      },
      {
        key: 'kbeGuidelines',
        label: '设计指南',
        icon: '🧭',
        children: [
          { key: 'kbeGdImport', label: '指南导入', icon: '⇪' },
          { key: 'kbeGdSearch', label: '指南检索', icon: '🔍' },
        ],
      },
      {
        key: 'kbeLessons',
        label: '经验教训',
        icon: '💡',
        children: [
          { key: 'kbeLlImport', label: '经验导入', icon: '⇪' },
          { key: 'kbeLlSearch', label: '经验检索', icon: '🔍' },
        ],
      },
      {
        key: 'kbePapers',
        label: '论文/专利',
        icon: '📄',
        children: [
          { key: 'kbePtImport', label: '论文专利导入', icon: '⇪' },
          { key: 'kbePtSearch', label: '论文专利检索', icon: '🔍' },
        ],
      },
      {
        key: 'fmea',
        label: 'FMEA库',
        icon: '◈',
        children: [
          { key: 'fmeaImport', label: 'FMEA 导入', icon: '⇪' },
          { key: 'fmeaSearch', label: 'FMEA 检索', icon: '🔍' },
        ],
      },
      {
        key: 'training',
        label: '培训',
        icon: '🎓',
        children: [
          { key: 'trainingImport', label: '培训资料导入', icon: '⇪' },
          { key: 'trainingSearch', label: '培训资料检索', icon: '🔍' },
        ],
      },
    ],
  },
  { key: 'ai', label: 'AI', icon: '✦', children: [{ key: 'aiOptimize', label: '公式优化', icon: '◈' }] },
  { key: 'settings', label: '设置', icon: '⚙' },
];

/** 标准版不提供的导入 / 校准类页面（知识经验库四类资料在标准版只读，保护原始资料） */
const STANDARD_HIDDEN_PAGES = new Set<Page>([
  'testsImport', 'lab', 'caeImport', 'materialImport', 'fmeaImport',
  'trainingImport', 'theoryImport', 'kbeStdImport', 'kbeGdImport', 'kbeLlImport', 'kbePtImport',
  'aiOptimize', // AI 公式优化模块（含标定引擎、分阶段拟合、不确定度分析）
]);

/** 标准版导航：剔除导入类页面，并把只剩检索项的子分组上提为直接的检索入口 */
function standardNav(items: NavItem[]): NavItem[] {
  const out: NavItem[] = [];
  for (const item of items) {
    if (!('children' in item)) {
      if (!STANDARD_HIDDEN_PAGES.has(item.key)) out.push(item);
      continue;
    }
    const children = standardNav(item.children);
    if (children.length === 0) continue;
    const allLeaves = children.every((c) => !('children' in c));
    if (allLeaves && (item.key === 'reports' || item.key === 'virtualValidation')) {
      out.push(...children);
    } else {
      out.push({ ...item, children });
    }
  }
  return out;
}

const APP_NAV: NavItem[] = IS_STANDARD ? standardNav(NAV) : NAV;

/** 某页面是否属于某个父组（决定组级高亮，支持多级嵌套） */
function groupContains(group: NavGroup, p: Page): boolean {
  return group.children.some((c) => {
    if ('children' in c) return groupContains(c, p);
    if (c.key === p) return true;
    if (c.key === 'library') return p === 'calc';
    if (c.key === 'history') return p === 'compare';
    return false;
  });
}

/** 记住每个用户上次选中的项目 */
function savedProjectId(userId: string): string | null {
  return window.localStorage.getItem(`ctr.currentProject.${userId}`);
}

export function App() {
  const [user, setUser] = useState<CtrUser | null>(null);
  const [page, setPage] = useState<Page>('home');
  const [formula, setFormula] = useState<FormulaSpec | null>(null);
  const [compare, setCompare] = useState<{ a: HistoryEntry; b: HistoryEntry } | null>(null);
  const [libDomain, setLibDomain] = useState<string | undefined>(undefined);
  const [projects, setProjects] = useState<Project[]>([]);
  const [currentProject, setCurrentProject] = useState<Project | null>(null);
  // 启动时所有模块分组默认折叠，仅一级入口可见，便于操作者快速定位
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  // 审批弹窗（李华东收到新请求时弹出）
  const [approvalRequest, setApprovalRequest] = useState<{
    requestId: string;
    fileName: string;
    operator: string;
    createdAt: number;
  } | null>(null);
  const [approvalMsg, setApprovalMsg] = useState('');
  // 导出方等待审批时的全屏提示（避免点了导出却像没反应）
  const [approvalWaiting, setApprovalWaiting] = useState<string | null>(null);
  // 退出登录 / 关闭窗口前的未保存确认：logout=退出登录，close=关闭窗口
  const [exitPrompt, setExitPrompt] = useState<'logout' | 'close' | null>(null);
  const [exitBusy, setExitBusy] = useState(false);
  const [exitMsg, setExitMsg] = useState('');

  // 监听审批请求（仅标准版 + 审批人账号生效）
  useEffect(() => {
    if (!IS_STANDARD || !user || user.username !== '李华东') return;
    const un = api.approval.onNewRequest((req) => {
      setApprovalRequest(req);
      setApprovalMsg('');
    });
    return un;
  }, [user]);

  // 监听「等待审批」进度（所有标准版账号可见）
  useEffect(() => {
    if (!IS_STANDARD || !user) return;
    const un = api.approval.onProgress((p) => {
      setApprovalWaiting(p.phase === 'waiting' ? p.fileName : null);
    });
    return un;
  }, [user]);

  // 标准版兜底：隐藏页面（如旧状态残留）统一回到工作台
  useEffect(() => {
    if (IS_STANDARD && STANDARD_HIDDEN_PAGES.has(page)) setPage('home');
  }, [page]);

  // 启用已发布过的编织管标定系数（无发布记录时沿用公式内置默认值）
  useEffect(() => {
    if (!user) {
      setActiveWovenTubeCalib(null);
      return;
    }
    let alive = true;
    api.ai
      .listCalibrations()
      .then((list) => {
        if (!alive) return;
        const released = list.find(
          (r) => r.formulaId === 'acoustics.muffler.wovenTube' && r.status === 'released',
        );
        if (!released) {
          setActiveWovenTubeCalib(null);
          return;
        }
        const value = (key: string) => released.params.find((p) => p.key === key)?.value;
        const CR = value('C_R');
        const AL = value('A_L');
        const BL = value('B_L');
        const ok = [CR, AL, BL].every((v) => typeof v === 'number' && Number.isFinite(v));
        setActiveWovenTubeCalib(ok ? { CR: CR as number, AL: AL as number, BL: BL as number } : null);
      })
      .catch(() => {
        if (alive) setActiveWovenTubeCalib(null);
      });
    return () => {
      alive = false;
    };
  }, [user]);

  // 启用已发布过的赫姆霍兹标定系数（无发布记录时沿用 H0 基准 δout=ψd，ψ=0.75）
  useEffect(() => {
    if (!user) {
      setActiveHelmholtzCalib(null);
      return;
    }
    let alive = true;
    api.ai
      .listCalibrations()
      .then((list) => {
        if (!alive) return;
        const released = list.find(
          (r) => r.formulaId === 'acoustics.muffler.helmholtz' && r.status === 'released',
        );
        if (!released) {
          setActiveHelmholtzCalib(null);
          return;
        }
        const map: Record<string, number> = {};
        for (const p of released.params) map[p.key] = p.value;
        setActiveHelmholtzCalib(paramsToHelmholtzCalib(map));
      })
      .catch(() => {
        if (alive) setActiveHelmholtzCalib(null);
      });
    return () => {
      alive = false;
    };
  }, [user]);

  // 侧边栏可拖动宽度
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    const v = window.localStorage.getItem('ctr.sidebarWidth');
    const n = v ? Number(v) : 216;
    return Number.isFinite(n) && n >= 160 && n <= 420 ? n : 216;
  });

  useEffect(() => {
    window.localStorage.setItem('ctr.sidebarWidth', String(sidebarWidth));
  }, [sidebarWidth]);

  const refreshProjects = useCallback(async () => {
    if (!user) return;
    const list = await api.project.list(user.id);
    setProjects(list);
    const keep = list.find((p) => p.id === savedProjectId(user.id));
    setCurrentProject((prev) => keep ?? (prev && list.find((p) => p.id === prev.id)) ?? null);
  }, [user]);

  useEffect(() => {
    refreshProjects();
  }, [refreshProjects]);

  const selectProject = useCallback(
    (p: Project | null) => {
      setCurrentProject(p);
      if (user) {
        if (p) window.localStorage.setItem(`ctr.currentProject.${user.id}`, p.id);
        else window.localStorage.removeItem(`ctr.currentProject.${user.id}`);
      }
    },
    [user],
  );

  const openFormula = useCallback((f: FormulaSpec) => {
    recordRecent(f.id);
    setFormula(f);
    setPage('calc');
  }, []);

  const openById = useCallback((id: string) => {
    const f = getFormula(id);
    if (f) openFormula(f);
  }, [openFormula]);

  // 侧边栏宽度拖动（用 requestAnimationFrame 合并高频 mousemove，避免每像素一次渲染）
  const handleSidebarResize = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const startW = sidebarWidth;
      const minW = 160, maxW = 420;
      let pending = startW;
      let raf = 0;
      const flush = () => {
        raf = 0;
        setSidebarWidth(pending);
      };
      const onMove = (ev: MouseEvent) => {
        pending = Math.min(maxW, Math.max(minW, startW + (ev.clientX - startX)));
        if (!raf) raf = window.requestAnimationFrame(flush);
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        if (raf) {
          window.cancelAnimationFrame(raf);
          raf = 0;
        }
        setSidebarWidth(pending);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
    },
    [sidebarWidth],
  );

  useEffect(() => {
    if (!user) return;
    // 未授权时仅提示，不阻断使用（试用模式），授权策略可在设置页激活
    window.document.title = `${BRAND.productName} - ${BRAND.companyShort}`;
  }, [user]);

  // 关闭窗口守卫：主进程拦截 close 事件后通知渲染进程，复用同一套未保存确认流程
  useEffect(() => {
    const off = api.app.onCloseRequest(() => {
      // 先回执 pending，暂停主进程的超时兜底，避免用户停留在确认弹层时窗口被强制关闭
      api.app.replyClose('pending');
      if (!isUnsaved()) {
        api.app.replyClose('discard');
        return;
      }
      setExitMsg('');
      setExitPrompt('close');
    });
    return off;
  }, []);

  const closeExitPrompt = () => {
    setExitPrompt(null);
    setExitBusy(false);
    setExitMsg('');
  };

  /** 顶部栏「退出登录」：不存在未保存修改时直接回到登录页 */
  const requestLogout = () => {
    if (exitBusy) return;
    if (!isUnsaved()) {
      clearUnsaved();
      setUser(null);
      return;
    }
    setExitMsg('');
    setExitPrompt('logout');
  };

  /** 「保存并退出」：先执行当前编辑页注册的保存动作，失败则留在弹层 */
  const handleSaveExit = async () => {
    if (exitBusy) return;
    const mode = exitPrompt;
    setExitBusy(true);
    setExitMsg('');
    const ok = await runSaveHandler();
    setExitBusy(false);
    if (!ok) {
      setExitMsg('保存失败，请检查编辑内容后重试');
      return;
    }
    clearUnsaved();
    closeExitPrompt();
    if (mode === 'logout') setUser(null);
    else if (mode === 'close') void api.app.replyClose('save');
  };

  /** 「放弃修改」：丢弃未保存内容后继续退出 */
  const handleDiscardExit = () => {
    if (exitBusy) return;
    const mode = exitPrompt;
    clearUnsaved();
    closeExitPrompt();
    if (mode === 'logout') setUser(null);
    else if (mode === 'close') void api.app.replyClose('discard');
  };

  /** 「取消」：关闭退出登录弹层；关闭窗口场景还需回执主进程保持窗口打开 */
  const handleCancelExit = () => {
    if (exitBusy) return;
    const mode = exitPrompt;
    closeExitPrompt();
    if (mode === 'close') void api.app.replyClose('cancel');
  };

  if (!user) {
    return <LoginPage onLogin={setUser} />;
  }

  const pageTitle: Record<Page, string> = {
    home: '工作台',
    projects: '项目管理',
    library: '公式库',
    calc: formula?.title ?? '计算',
    history: '计算记录',
    projectCheck: '项目校核包',
    testsImport: '试验报告导入',
    testsSearch: '试验报告检索',
    lab: '实验数据入库与模型校准',
    caeImport: 'CAE报告导入',
    caeSearch: 'CAE报告检索',
    materialImport: '材料数据导入',
    materialSearch: '材料检索',
    fmeaImport: 'FMEA 导入',
    fmeaSearch: 'FMEA 检索',
    trainingImport: '培训资料导入',
    trainingSearch: '培训资料检索',
    theoryImport: '知识理论导入',
    theorySearch: '知识理论检索',
    productLib: '产品定义库',
    db: '产品数据库',
    kbeStdImport: '标准&规范 · 资料导入',
    kbeStdSearch: '标准&规范 · 资料检索',
    kbeGdImport: '设计指南 · 资料导入',
    kbeGdSearch: '设计指南 · 资料检索',
    kbeLlImport: '经验教训 · 资料导入',
    kbeLlSearch: '经验教训 · 资料检索',
    kbePtImport: '论文/专利 · 资料导入',
    kbePtSearch: '论文/专利 · 资料检索',
    compare: '方案对比',
    aiOptimize: 'AI · 公式优化',
    settings: '设置',
  };

  /** 递归渲染左侧导航（支持「产品验证 → 试验报告」这类二级分组） */
  const renderNavItems = (items: Array<NavLeaf | NavGroup>, depth: number): ReactNode[] =>
    items.map((n): ReactNode => {
      if ('children' in n) {
        const open = expanded.has(n.key);
        const active = groupContains(n, page);
        const base = depth > 0 ? 'nav-item nav-sub' : 'nav-item';
        return (
          <div key={n.key} className="nav-group">
            <button
              className={active ? `${base} active` : base}
              onClick={() => {
                const next = new Set(expanded);
                if (next.has(n.key)) next.delete(n.key);
                else next.add(n.key);
                setExpanded(next);
              }}
            >
              <span className="nav-icon">{n.icon}</span>
              {n.label}
              <span className={open ? 'nav-chev open' : 'nav-chev'}>›</span>
            </button>
            {open && renderNavItems(n.children, depth + 1)}
          </div>
        );
      }
      const active = n.key === page || (n.key === 'library' && page === 'calc');
      const cls = `nav-item${depth > 0 ? ' nav-sub' : ''}${depth > 1 ? ' nav-sub-2' : ''}${active ? ' active' : ''}`;
      return (
        <button
          key={n.key}
          className={cls}
          onClick={() => {
            if (n.key === 'library') setLibDomain(undefined);
            setPage(n.key);
          }}
        >
          <span className="nav-icon">{n.icon}</span>
          {n.label}
        </button>
      );
    });

  return (
    <div className="app-shell">
      <aside className="sidebar" style={{ width: sidebarWidth }}>
        <div className="sidebar-brand">
          <img src={BRAND.logoUrl} alt="LOGO" />
          <div className="sb-text">
            <div className="sb-company">{BRAND.companyShort}</div>
            <div className="sb-product">{BRAND.productShort}</div>
          </div>
        </div>
        <nav className="sidebar-nav">{renderNavItems(APP_NAV, 0)}</nav>
        <div className="sidebar-footer">
          <div className="sf-version">
            v{BRAND.version}
            {IS_STANDARD ? ' · 标准版' : ''} · {__BUILD_TIME__.slice(0, 16).replace('T', ' ')}
          </div>
          <div className="sf-copy">{BRAND.companyName}</div>
        </div>
      </aside>
      <div className="sidebar-resizer" onMouseDown={handleSidebarResize} />

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-title">{pageTitle[page]}</div>
          <div className="topbar-user">
            <span className="tu-project-label">当前项目</span>
            <select
              className="tu-project"
              value={currentProject?.id ?? ''}
              onChange={(e) => {
                const p = projects.find((x) => x.id === e.target.value) ?? null;
                selectProject(p);
              }}
            >
              <option value="">（临时计算）</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <span className="tu-name">{user.displayName || user.username}</span>
            <span className="tu-role">{user.role === 'admin' ? '管理员' : '工程师'}</span>
            <button className="btn-link" onClick={requestLogout}>
              退出登录
            </button>
          </div>
        </header>

        <main
          className={
            'content' +
            (page === 'home' || page === 'projects' || page === 'history'
              ? ''
              : ' content-inner-scroll')
          }
        >
          <Suspense fallback={<PageLoading />}>
          {page === 'home' && (
            <HomePage
              user={user}
              onOpenLibrary={(d) => {
                setLibDomain(d);
                setPage('library');
              }}
              onReopen={openById}
            />
          )}
          {page === 'projects' && (
            <ProjectsPage
              user={user}
              projects={projects}
              currentProject={currentProject}
              onSelectProject={selectProject}
              onProjectsChange={refreshProjects}
            />
          )}
          {page === 'library' && (
            <LibraryPage key={libDomain ?? 'all'} onOpen={openFormula} initialDomain={libDomain} />
          )}
          {page === 'calc' && formula && (
            <CalculatorPage
              formula={formula}
              user={user}
              project={currentProject}
              onBack={() => setPage('library')}
              onOpenFormula={openFormula}
            />
          )}
          {page === 'history' && (
            <HistoryPage
              user={user}
              projects={projects}
              onReopen={openById}
              onOpenCompare={(a, b) => {
                setCompare({ a, b });
                setPage('compare');
              }}
            />
          )}
          {page === 'projectCheck' && (
            <ProjectCheckPage user={user} projects={projects} currentProject={currentProject} />
          )}
          {page === 'testsImport' && <TestReportsPage user={user} currentProject={currentProject} />}
          {page === 'testsSearch' && <TestsSearchPage user={user} />}
          {page === 'lab' && <LabPage user={user} />}
          {page === 'caeImport' && <CaeReportsPage user={user} currentProject={currentProject} />}
          {page === 'caeSearch' && <CaeSearchPage user={user} />}
          {page === 'materialImport' && <MaterialsImportPage user={user} />}
          {page === 'materialSearch' && <MaterialsSearchPage user={user} />}
          {page === 'fmeaImport' && <FmeaImportPage user={user} />}
          {page === 'fmeaSearch' && <FmeaSearchPage user={user} onOpenImport={() => setPage('fmeaImport')} />}
          {page === 'trainingImport' && <TrainingImportPage user={user} />}
          {page === 'trainingSearch' && <TrainingSearchPage user={user} onOpenImport={() => setPage('trainingImport')} />}
          {page === 'theoryImport' && <TheoryImportPage user={user} />}
          {page === 'theorySearch' && <TheorySearchPage user={user} onOpenImport={() => setPage('theoryImport')} />}
          {page === 'productLib' && <ProductLibraryPage user={user} />}
          {page === 'db' && <DatabasePage user={user} onNavigate={setPage} />}
          {page === 'kbeStdImport' && <KbeDocImportPage user={user} category="standards" />}
          {page === 'kbeStdSearch' && <KbeDocSearchPage user={user} category="standards" />}
          {page === 'kbeGdImport' && <KbeDocImportPage user={user} category="guidelines" />}
          {page === 'kbeGdSearch' && <KbeDocSearchPage user={user} category="guidelines" />}
          {page === 'kbeLlImport' && <KbeDocImportPage user={user} category="lessons" />}
          {page === 'kbeLlSearch' && <KbeDocSearchPage user={user} category="lessons" />}
          {page === 'kbePtImport' && <KbeDocImportPage user={user} category="papers" />}
          {page === 'kbePtSearch' && <KbeDocSearchPage user={user} category="papers" />}
          {page === 'compare' && compare && (
            <ComparePanel a={compare.a} b={compare.b} onBack={() => setPage('history')} />
          )}
          {page === 'aiOptimize' && <AiOptimizePage user={user} onBack={() => setPage('home')} />}
          {page === 'settings' && <SettingsPage user={user} />}
          </Suspense>
        </main>
      </div>

      {approvalWaiting && (
        <div className="modal-overlay">
          <div className="modal approval-modal" onClick={(e) => e.stopPropagation()}>
            <h3>正在等待李华东审批</h3>
            <p className="approval-filename">{approvalWaiting}</p>
            <p className="approval-hint">
              已向审批服务发出请求，请让李华东在「设置 → 审批服务」中点击「解密」。
              审批通过后文件会自动加密保存（最长等待 60 秒）。
            </p>
          </div>
        </div>
      )}

      {approvalRequest && (
        <div
          className="modal-overlay"
          onClick={() => setApprovalRequest(null)}
        >
          <div
            className="modal approval-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <h3>审批请求</h3>
            <p className="approval-info">
              <b>{approvalRequest.operator}</b> 请求导出：
            </p>
            <p className="approval-filename">{approvalRequest.fileName}</p>
            <p className="approval-hint">
              解密令牌 5 分钟内有效，过期后无法解密 .ctre 文件。
            </p>
            <div className="approval-actions">
              <button
                className="btn-primary sm"
                onClick={async () => {
                  const res = await api.approval.resolve({
                    requestId: approvalRequest.requestId,
                    action: 'approve',
                  });
                  if (res.ok) {
                    setApprovalMsg('已解密，令牌已返回导出方');
                    setApprovalRequest(null);
                  } else {
                    setApprovalMsg(res.message ?? '操作失败');
                  }
                }}
              >
                解密（批准）
              </button>
              <button
                className="btn-danger sm"
                onClick={async () => {
                  const res = await api.approval.resolve({
                    requestId: approvalRequest.requestId,
                    action: 'reject',
                  });
                  if (res.ok) {
                    setApprovalMsg('已拒绝，导出方将收到拒绝提示');
                    setApprovalRequest(null);
                  } else {
                    setApprovalMsg(res.message ?? '操作失败');
                  }
                }}
                style={{ marginLeft: 8 }}
              >
                拒绝
              </button>
            </div>
            {approvalMsg && <div className="license-msg">{approvalMsg}</div>}
            <p className="approval-timestamp">
              申请时间：{new Date(approvalRequest.createdAt).toLocaleString()}
            </p>
          </div>
        </div>
      )}

      {exitPrompt && (
        <div className="modal-overlay">
          <div className="modal approval-modal exit-modal" onClick={(e) => e.stopPropagation()}>
            <h3>未保存的修改</h3>
            <p className="approval-hint">当前项目存在未保存的修改，是否保存后退出？</p>
            {exitMsg && <div className="license-msg">{exitMsg}</div>}
            <div className="exit-actions">
              <button className="btn-primary sm" onClick={handleSaveExit} disabled={exitBusy}>
                {exitBusy ? '保存中…' : '保存并退出'}
              </button>
              <button className="btn-ghost sm" onClick={handleDiscardExit} disabled={exitBusy}>
                放弃修改
              </button>
              <button className="btn-ghost sm" onClick={handleCancelExit} disabled={exitBusy}>
                取消
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
