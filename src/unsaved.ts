/**
 * 全局「未保存修改」状态登记器。
 *
 * 编辑类页面（材料 / FMEA / 知识理论 / 培训资料）在表单字段被修改时调用 markUnsaved()，
 * 保存成功或主动取消编辑时调用 clearUnsaved()。App 在「退出登录」和主窗口关闭时
 * 通过 isUnsaved() 判断是否需要弹出「保存并退出 / 放弃修改 / 取消」确认框。
 *
 * 保存动作由当前编辑页面通过 registerSaveHandler() 注册，退出确认时由 runSaveHandler()
 * 统一调用；未注册时视为无待保存内容，直接放行。
 */

let dirty = false;
const listeners = new Set<(dirty: boolean) => void>();
let saveHandler: (() => Promise<boolean>) | null = null;

/** 标记当前存在未保存的修改 */
export function markUnsaved(): void {
  if (dirty) return;
  dirty = true;
  listeners.forEach((fn) => fn(true));
}

/** 清除未保存标记（保存成功或主动放弃修改后调用） */
export function clearUnsaved(): void {
  if (!dirty) return;
  dirty = false;
  listeners.forEach((fn) => fn(false));
}

/** 当前是否存在未保存的修改 */
export function isUnsaved(): boolean {
  return dirty;
}

/** 订阅未保存状态变化，返回取消订阅函数 */
export function subscribeUnsaved(fn: (dirty: boolean) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** 注册/注销当前编辑页面的保存回调（传 null 表示注销） */
export function registerSaveHandler(fn: (() => Promise<boolean>) | null): void {
  saveHandler = fn;
}

/**
 * 执行当前页面的保存回调。
 * 返回 true 表示可以继续退出；未注册回调时视为无需保存，直接放行。
 */
export async function runSaveHandler(): Promise<boolean> {
  if (!saveHandler) {
    clearUnsaved();
    return true;
  }
  try {
    return await saveHandler();
  } catch (err) {
    console.warn('退出前保存失败：', err instanceof Error ? err.message : String(err));
    return false;
  }
}
