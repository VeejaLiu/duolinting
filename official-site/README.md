# DuolinTing 官网

DuolinTing 官网是主仓库内的独立项目，负责产品介绍、网页学习端引导、Android APK 发布说明、隐私政策和使用条款。它不属于主仓库的 npm workspaces，也不依赖后端、数据库或共享 packages。

## 本地启动

需要 Node.js `22.13.1`（或任意 `>=22.13.0` 版本）。项目根目录中的 `.nvmrc` 已固定为 `22.13.1`。

```bash
nvm use
npm ci
npm run dev
```

VS Code 可直接运行 `Dev: Official Site`。该任务会选择 Node.js 22.13.1、启动官网，并在服务就绪后打开浏览器。

官网默认地址是 `http://localhost:3000`；当前本机环境也可通过 `http://[::1]:3000` 访问。若要使用“网页立即体验”，请同时启动主项目的 `Dev: Web App` 或 `Start All`。

## 网页学习端地址配置

“网页立即体验” / “Try on the web” 使用 `VITE_LEARNER_APP_URL`。这是公开的前端构建变量，不可放置密码、令牌或其他敏感信息。

| 场景 | 文件 | 当前地址 | 何时读取 |
| --- | --- | --- | --- |
| 本地 Test | `.env.development.local` | `http://127.0.0.1:8101` | `npm run dev` 启动时 |
| 本地生产构建验证 | `.env.production.local` | `https://app.duolinting.cn` | `npm run build` / `npm run start` 时 |
| 新环境模板 | `.env.example` | `https://your-learner-app.example.com` | 复制并填入环境地址后 |
| Docker 构建 | 构建参数 `VITE_LEARNER_APP_URL` | 部署者配置的公开学习端地址 | 镜像构建时 |

`.env.development.local` 和 `.env.production.local` 被 Git 忽略，方便每台开发机维护不同的地址；`.env.example` 会提交到版本库作为字段模板。

Vite 会把 `VITE_*` 地址写入浏览器产物。因此：

- 修改本地 Test 地址后，必须重启 `Dev: Official Site`。
- 修改生产地址后，必须重新构建官网镜像并替换运行中的容器。
- 线上地址必须是学习端的公开 HTTPS 地址；不能写 `127.0.0.1`、`localhost` 或局域网 IP，因为它们在访问者浏览器中指向访问者自己的设备。
- 未配置地址时，官网会禁用“网页立即体验”，不会猜测或回退到本地地址。

## 质量检查

```bash
npm run lint
npm run build
npm test
```

`npm run build` 会同时生成 `dist/standalone`。Docker 镜像会基于该产物补齐 vinext 所需的 React 运行时，形成最小的 Node.js 服务镜像。

## Docker

使用 [Dockerfile](Dockerfile) 构建官网容器。容器监听 3000 端口，学习端的公开 HTTPS 地址通过构建参数 `VITE_LEARNER_APP_URL` 配置。

## SEO 与搜索引擎收录

官网把 `https://www.duolinting.cn` 作为唯一公开规范域名。生产构建使用 `VITE_OFFICIAL_SITE_URL` 生成 canonical URL、`robots.txt`、`sitemap.xml`、Open Graph 与 JSON-LD；默认值已经是该地址。只有在预览环境中需要使用不同公开域名时才覆盖它。

官网会公开以下搜索发现资产：

- `https://www.duolinting.cn/robots.txt`
- `https://www.duolinting.cn/sitemap.xml`
- 中文页面：`/`、`/download`、`/contribute`、`/support`、`/privacy`、`/terms`
- 英文页面：`/en`、`/en/download`、`/en/contribute`、`/en/support`、`/en/privacy`、`/en/terms`
- 练习与学习方法页（动态路由，内容来自 `app/content/landing-pages.ts`）：`/practice/<slug>` 与 `/en/practice/<slug>`，覆盖泛听、精听、难点复习，以及听写、词汇积累方法。后两个主题明确说明当前无内置听写、笔记与收词入口，使用纸笔或学习者自己的笔记工具。
- 博客与教程（动态路由，内容来自 `app/content/blog-posts.ts`）：`/blog`、`/en/blog`、`/blog/<slug>`、`/en/blog/<slug>`，当前覆盖精听方法、YouZack 替代、SRT 字幕做听力练习三篇。

每个中英文对应页面都包含 canonical 与 `hreflang`，并将完整正文服务端输出。首页提供组织、网站、软件产品和 FAQ 结构化数据；贡献指南提供 `HowTo` 结构化数据；练习方式落地页提供 `BreadcrumbList` 与 `FAQPage` 结构化数据；博客文章提供 `BlogPosting` 与 `BreadcrumbList` 结构化数据。落地页与博客共用同一套 `generateStaticParams` + `generateMetadata` 动态路由骨架。

## 项目结构

- `app/`：官网页面、文案和发布配置。
- `app/content/learner-web.ts`：网页学习端入口的唯一读取点。
- `app/content/android-release.ts`：Android APK 发布清单；只有最终签名 APK 的 HTTPS 地址、文件大小、SHA-256 和日期齐全后才可标记发布。
- `app/content/landing-pages.ts`：练习方式落地页的唯一内容数据源，由 `app/practice/[slug]` 与 `app/en/practice/[slug]` 动态路由消费。
- `app/content/blog-posts.ts`：博客文章的唯一内容数据源，由 `app/blog/[slug]` 与 `app/en/blog/[slug]` 动态路由消费；选题大纲见 `docs/seo-blog-outlines.md`。
- `scripts/generate-og-images.mjs`：为落地页和博客生成 `public/og-<slug>.png` 社交图（satori + sharp，含 CJK 字体），新增页面后重跑一次。
- `public/`：来自实际学习端、移动端和管理端的产品素材。
- `Dockerfile`：线上独立运行镜像。
- `.openai/hosting.json`：现有 Sites 项目配置；本次没有执行 Sites 发布。
