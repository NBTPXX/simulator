# Gantry Simulator

React + Three.js 龙门打印机模拟器。支持 G-code 预览、手动移动、打印件脱落、喷嘴粘连、料丝碰撞和画面录制。

在线使用：https://idm.chimera3d.top/simulator/

## 构建

使用 Node.js 22 或更新版本，在仓库根目录执行：

    npm ci
    npm run build
    npm test

静态站点入口为 dist/index.html。GantryMotion/Gantry.html 是同一份可直接打开的离线版本。模型与 Worker 均嵌入文件，G-code 在浏览器内解析。

## 结构

- src/App.jsx：React 操作界面。src/main.js：Three.js 场景及播放控制。
- src/toolpath.mjs、src/print-model.mjs：路径解析和分层模型。
- src/failure.mjs、src/soft-strand.mjs、src/detached.mjs：故障模拟、缓存、料丝及刚体。
- GantryMotion/Gantry.glb 与 src/Stealthburner.glb：打包时合并的模型。

模拟是视觉近似，不是打印机控制或加工安全验证。原地绕圈样例仅供模拟器使用。

## 部署

可将 dist/index.html 部署在任意静态路径。本站使用 /opt/simulator/index.next 暂存新文件，在服务器运行 deploy/activate.sh 验证 Nginx 并切换。若其他服务重写同一站点配置，需要保留 /simulator 路由。
