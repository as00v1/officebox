import type { Bridge, RuntimeMode } from '../bridge';

/** 壳层运行时快照：由 bootstrap 在后端探测完成后注入 */
export interface RuntimeSnapshot {
  mode: RuntimeMode;
  label: string;
  backendReachable: boolean;
}

/** 模块挂载上下文 */
export interface ModuleContext {
  bridge: Bridge;
  /** 模块独占的挂载容器，切换模块时由壳层清空 */
  container: HTMLElement;
  runtime: RuntimeSnapshot;
  /** 登记清理函数，模块卸载或切换时逆序执行 */
  onCleanup(dispose: () => void): void;
}

/** 业务模块契约：每个功能页实现一个 AppModule */
export interface AppModule {
  /** 路由 id，对应 `#/<id>` */
  id: string;
  title: string;
  summary: string;
  /** 挂载页面；异步挂载期间被切走时，已登记的清理函数仍会执行 */
  mount(context: ModuleContext): void | Promise<void>;
  /** 可选的卸载钩子（DOM 清理由壳层负责，这里放定时器/订阅等） */
  unmount?(): void;
}
