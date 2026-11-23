const { contextBridge, ipcRenderer, webUtils } = require('electron');

// 通过预加载脚本暴露受控接口，渲染进程不直接接触 Node API
const bridge = {
  auth: {
    status: () => ipcRenderer.invoke('auth:status'),
    register: (p) => ipcRenderer.invoke('auth:register', p),
    login: (p) => ipcRenderer.invoke('auth:login', p),
    list: () => ipcRenderer.invoke('auth:list'),
  },
  history: {
    save: (r) => ipcRenderer.invoke('history:save', r),
    list: (userId) => ipcRenderer.invoke('history:list', userId),
    remove: (id) => ipcRenderer.invoke('history:remove', id),
  },
  project: {
    list: (userId) => ipcRenderer.invoke('project:list', userId),
    create: (p) => ipcRenderer.invoke('project:create', p),
    remove: (id) => ipcRenderer.invoke('project:remove', id),
  },
  license: {
    info: () => ipcRenderer.invoke('license:info'),
    activate: (code) => ipcRenderer.invoke('license:activate', code),
  },
  maintenance: {
    backups: () => ipcRenderer.invoke('store:backups'),
    backupNow: () => ipcRenderer.invoke('store:backupNow'),
    restore: (name) => ipcRenderer.invoke('store:restore', name),
  },
  approval: {
    status: (username) => ipcRenderer.invoke('approval:status', username),
    startServer: () => ipcRenderer.invoke('approval:startServer'),
    stopServer: () => ipcRenderer.invoke('approval:stopServer'),
    listPending: () => ipcRenderer.invoke('approval:listPending'),
    resolve: (p) => ipcRenderer.invoke('approval:resolve', p),
    saveClientConfig: (p) => ipcRenderer.invoke('approval:saveClientConfig', p),
    getServerConfig: () => ipcRenderer.invoke('approval:getServerConfig'),
    setAllowedCidrs: (p) => ipcRenderer.invoke('approval:setAllowedCidrs', p),
    testConnection: (p) => ipcRenderer.invoke('approval:testConnection', p),
    decryptWithToken: (p) => ipcRenderer.invoke('approval:decryptWithToken', p),
    onNewRequest: (cb) => {
      ipcRenderer.on('approval:newRequest', (_e, req) => cb(req));
      return () => ipcRenderer.removeAllListeners('approval:newRequest');
    },
    /** 导出方等待审批的进度事件：phase = 'waiting' | 'done' */
    onProgress: (cb) => {
      ipcRenderer.on('approval:progress', (_e, p) => cb(p));
      return () => ipcRenderer.removeAllListeners('approval:progress');
    },
  },
  file: {
    save: (payload) => ipcRenderer.invoke('export:save', payload),
    saveDocx: (payload) => ipcRenderer.invoke('export:docx', payload),
    savePdf: (payload) => ipcRenderer.invoke('export:pdf', payload),
    saveXlsx: (payload) => ipcRenderer.invoke('export:xlsx', payload),
    /** 导出报告原件副本（另存归档文件） */
    copyOut: (payload) => ipcRenderer.invoke('file:copyOut', payload),
    getPath: (file) => webUtils.getPathForFile(file),
  },
  pdf: {
    extractText: (filePath) => ipcRenderer.invoke('test:pdfText', filePath),
    ocrFirstPage: (filePath) => ipcRenderer.invoke('pdf:ocrFirstPage', filePath),
    /** 内置阅读器：页数与尺寸 */
    pageInfo: (filePath) => ipcRenderer.invoke('pdf:pageInfo', filePath),
    /** 内置阅读器：渲染指定页为 PNG data URL */
    renderPage: (p) => ipcRenderer.invoke('pdf:renderPage', p),
  },
  material: {
    write: (p) => ipcRenderer.invoke('material:write', p),
  },
  fmea: {
    write: (p) => ipcRenderer.invoke('fmea:write', p),
    listByProject: (p) => ipcRenderer.invoke('fmea:listByProject', p),
  },
  theory: {
    import: (p) => ipcRenderer.invoke('theory:import', p),
    list: () => ipcRenderer.invoke('theory:list'),
    update: (p) => ipcRenderer.invoke('theory:update', p),
    delete: (p) => ipcRenderer.invoke('theory:delete', p),
  },
  training: {
    import: (p) => ipcRenderer.invoke('training:import', p),
    list: () => ipcRenderer.invoke('training:list'),
    extractCover: (filePath) => ipcRenderer.invoke('training:extractCover', filePath),
    update: (p) => ipcRenderer.invoke('training:update', p),
    delete: (p) => ipcRenderer.invoke('training:delete', p),
  },
  db: {
    archive: (p) => ipcRenderer.invoke('db:archive', p),
    list: (p) => ipcRenderer.invoke('db:list', p),
    read: (p) => ipcRenderer.invoke('db:read', p),
    readText: (p) => ipcRenderer.invoke('db:readText', p),
    pdfData: (filePath) => ipcRenderer.invoke('db:pdfData', filePath),
    remove: (p) => ipcRenderer.invoke('db:delete', p),
    rename: (p) => ipcRenderer.invoke('db:rename', p),
    ping: () => ipcRenderer.invoke('db:ping'),
  },
  ppt: {
    /** CAE 报告：PPT / PPTX 转文字版 PDF，返回临时路径与 base64 */
    toPdf: (filePath) => ipcRenderer.invoke('ppt:toPdf', filePath),
    /** 清理转换产生的临时 PDF */
    cleanup: (pdfPath) => ipcRenderer.invoke('ppt:cleanup', pdfPath),
  },
  kbe: {
    /** 知识经验库：按分类浏览目录（标准&规范 / 设计指南 / 经验教训 / 论文专利） */
    browse: (p) => ipcRenderer.invoke('kbe:browse', p),
    /** 知识经验库四类资料：导入（统一转 PDF）/ 列表 / 删除 */
    docImport: (p) => ipcRenderer.invoke('kbe:docImport', p),
    docList: (p) => ipcRenderer.invoke('kbe:docList', p),
    docUpdate: (p) => ipcRenderer.invoke('kbe:docUpdate', p),
    docDelete: (p) => ipcRenderer.invoke('kbe:docDelete', p),
    docCite: (p) => ipcRenderer.invoke('kbe:docCite', p),
    /** 列出被某项目引用过的资料（导出计算书时附「附录 引用资料」） */
    listByProject: (p) => ipcRenderer.invoke('kbe:listByProject', p),
  },
  app: {
    info: () => ipcRenderer.invoke('app:info'),
    openPath: (filePath) => ipcRenderer.invoke('app:openPath', filePath),
    /** 主进程请求关闭窗口（渲染进程判断是否存在未保存修改后回执） */
    onCloseRequest: (cb) => {
      ipcRenderer.on('app:closeRequest', () => cb());
      return () => ipcRenderer.removeAllListeners('app:closeRequest');
    },
    /** 回传关闭确认结果：pending=已收到请求，save/discard=允许关闭，cancel=取消关闭 */
    replyClose: (action) => ipcRenderer.invoke('app:closeReply', action),
  },
  lab: {
    get: () => ipcRenderer.invoke('lab:get'),
    set: (snapshot) => ipcRenderer.invoke('lab:set', snapshot),
  },
  product: {
    get: () => ipcRenderer.invoke('product:get'),
    set: (snapshot) => ipcRenderer.invoke('product:set', snapshot),
  },
  ai: {
    listCalibrations: () => ipcRenderer.invoke('ai:listCalibrations'),
    saveCalibrations: (list) => ipcRenderer.invoke('ai:saveCalibrations', list),
    saveTrainingData: (payload) => ipcRenderer.invoke('ai:saveTrainingData', payload),
  },
};

contextBridge.exposeInMainWorld('ctr', bridge);
