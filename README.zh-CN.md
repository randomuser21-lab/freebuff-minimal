# Freebuff

[English](./README.md) | 简体中文

**全球用户规模最大的免费 AI 编程智能体，已有超过 100 万名开发者使用。** 由广告资助，免费无限量使用强大编程模型，无需订阅、信用卡或 API 密钥。

[Freebuff](https://freebuff.com) 将专业化编程智能体与前沿水准模型（包括基准测试达到 Claude Opus 5 水平的 DeepSeek V4.1 Flash）带到你的终端。本仓库是一个极简 fork：仅提供 Linux 命令行工具，不含桌面端、网页端或遥测。由 [Codebuff](https://codebuff.com) 团队打造，获 Y Combinator 支持。

## 快速开始

本 fork 提供单个 Linux 可执行文件（x64 或 arm64）。在任意项目中从终端运行 Freebuff：

```bash
curl -fsSL https://raw.githubusercontent.com/randomuser21-lab/freebuff-minimal/main/install.sh | sh
cd ~/my-project
freebuff
```

此命令安装 `randomuser21-lab/freebuff-minimal` fork。它不会自动更新；重新运行同一命令即可更新。

然后描述你想完成的任务。Freebuff 会找到相关文件、进行修改，并运行适合该项目的检查。完整文档请参阅 [Freebuff 文档](https://freebuff.com/docs)（[文档镜像](https://docs.freebuff.page/)）。

## 模型

Freebuff 在常规模型选择器中提供免费无限量使用的领先编程模型目录：

| 模型 | 访问范围 | 适用场景 |
| --- | --- | --- |
| **DeepSeek V4.1 Flash Fast** | 免费无限量 | DeepSeek V4.1 Flash 全速版，100 万上下文；基准测试达到 Claude Opus 5 水平 |
| **DeepSeek V4.1 Flash** | 免费无限量 | 同一 DeepSeek 模型，稳定速度运行，100 万上下文 |
| **DeepSeek V4.1 Flash Efficient** | 免费无限量 | 同一 DeepSeek 模型的高效模式 |
| **Solar Pro 4** | 免费无限量 | Upstage 更大、更强的模型；50 万上下文，仅支持文本 |
| **Solar Mini 4.5** | 免费无限量 | Upstage 的快速轻量模型；50 万上下文，仅支持文本 |
| **Beam 1.0**、**Glyph Cluster** 和 **Nemotron 3.5 Lightning** | 免费无限量 | 免费实验性模型；25.6 万上下文 |

**Gemini 3.1 Flash Lite** 在后台用于查找文件和研究等专业任务，不会出现在主模型选择器中。模型可能由量化（`Q8_0`）版本提供服务。


## Freebuff 的工作原理

Freebuff 使用 9 个专业化子智能体，而不是把所有任务都交给同一个模型和同一条提示词。根据任务需要，智能体会收集上下文、制定计划、编辑或研究、运行工具并审查结果。

- **代码库上下文** —— 文件查找智能体会在编辑前定位项目中的相关部分。
- **实现与审查** —— 智能体拆分工作、修改文件、运行命令，并支持逐轮 diff 审查与撤销。
- **研究与网页访问** —— 智能体查阅文档并读取网页内容。
- **本地并行工作** —— 智能体可隔离在各自的 git worktree 工作区中。

## 免费无限量访问

Freebuff 在全球所有国家和地区均免费无限量提供，由应用内广告资助，无需订阅、信用卡或 API 密钥。

开始前，Freebuff 会在模型选择器中显示模型特定的数据使用提示。

## 数据使用与隐私

**我的数据会用于训练 AI 吗？** 部分模型和功能会收集有限数据，用于广告、AI 训练以及与第三方共享或出售。

**我的数据会如何使用和存储？** Freebuff 使用你的消息、智能体轨迹和文件来运行服务并响应请求。我们可能会分析这些数据以及你的应用使用情况，用于个性化广告和训练广告模型。我们不会将单独上传的文件、项目文件或已连接的仓库提供给广告服务商。完整详情请参阅[隐私政策](https://freebuff.com/privacy-policy)。

**Freebuff 会读取我项目之外的文件吗？** 不会，但存在少数例外，例如智能体在对话中读取的文件、你主动分享的文件，以及智能体指令和技能等设置。完整详情请参阅[隐私政策](https://freebuff.com/privacy-policy)。

## 参与贡献

Freebuff 是一个使用 Bun 构建的 TypeScript monorepo。欢迎为产品、智能体、工具、文档和底层运行时贡献代码。

```bash
git clone https://github.com/randomuser21-lab/freebuff-minimal.git
cd freebuff-minimal
bun install
bun dev
```

环境配置及提交拉取请求前应运行的检查，请参阅[贡献指南](./CONTRIBUTING.md)、[开发指南](./docs/development.md)和[测试指南](./docs/testing.md)。

## 智能体框架

Freebuff 运行在本仓库中的开放多智能体框架之上。该框架负责编排、工具和 SDK。若要创建自定义智能体或将其嵌入其他应用，请参阅[智能体与工具指南](./docs/agents-and-tools.md)和 [`@codebuff/sdk`](https://www.npmjs.com/package/@codebuff/sdk)。

## 链接

- [官网](https://freebuff.com)
- [文档](https://freebuff.com/docs)（[docs.freebuff.page](https://docs.freebuff.page/)）
- [信任与安全](https://freebuff.com/trust)
- [GitHub Fork](https://github.com/randomuser21-lab/freebuff-minimal)
- [Discord](https://discord.gg/yXG3w7wxfs)
- [隐私政策](https://freebuff.com/privacy-policy)
- [许可证](./LICENSE)
