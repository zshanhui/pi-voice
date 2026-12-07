[English](README.md) · **简体中文**

# pi-voice

给 [pi](https://pi.dev) 加上语音：**点一下耳机，说话，回答会被念出来。**

轻点耳机开始听写；回答在流式输出的同时逐句朗读。用键盘输入的提问得到静默回答，所以两种模式共存在同一个会话里，不需要切换开关。一切都在你自己的机器上运行——whisper.cpp 负责语音转文字，Kokoro 负责文字转语音。不需要 API key，不需要账号，音频不会离开本机。

```
点耳机 → "listening" → 说话 → 再点一次 → 转写发出 → 回答朗读
```

听一段示例——这条回复在解释西班牙语片段检测的原理，一句英文、一句西语、一句中文交替朗读，音色逐句自动切换：

<audio controls src="media/trilingual-demo.mp3">你的浏览器不支持音频；可从下面下载。</audio>

（[下载示例音频](media/trilingual-demo.mp3)）

- 不离开键盘的听写：轻点耳机，或者连按两次 `Enter`。
- 回答边生成边朗读，音色随内容切换——新闻、代码，或者当前会话的默认音色。
- 静音不会被发给模型：麦克风被静音、误触，或者 whisper 凭空编出的内容（例如 `[BLANK_AUDIO]`），都会在消耗一次调用之前被丢掉。

## 安装

pi 会安装这两个扩展，但不会装运行时：ffmpeg、whisper 模型和 Kokoro 都由安装脚本负责，而 pi 不会替你运行它。

```bash
pi install git:github.com/zshanhui/pi-voice                 # 克隆、登记，完成
~/.pi/agent/git/github.com/zshanhui/pi-voice/scripts/setup.sh
```

想改代码？直接克隆后安装本地路径：

```bash
git clone https://github.com/zshanhui/pi-voice ~/pi-voice
cd ~/pi-voice && ./scripts/setup.sh
pi install ~/pi-voice
```

`pi -e <来源>` 可以只试一次而不写入配置；`pi update --extensions` 更新已安装的版本（用 `@v1` 或某个 commit 固定版本）。然后重启 pi，在「系统设置 → 隐私与安全性 → 麦克风」里为终端授权，并用 `/voice-doctor`（后端、模型、麦克风、哪个标签页会响应耳机点击）和 `/speak status`（音色、语速、引擎）确认。仅支持 macOS，且只在 macOS 上测试过——见[限制](#限制)。

### 安装脚本

幂等、只走 HTTPS，每次大文件下载前都会先询问。它安装 ffmpeg、whisper.cpp 可执行文件加 ggml 模型（有 API key 时跳过）、带两个模型文件的 Kokoro 虚拟环境，最后把 sidecar 和提示音 wav 复制到位。如果仍有需要处理的事项，它以**退出码 1** 结束，方便引导脚本判断。

| 命令 | 作用 |
|---|---|
| `./scripts/setup.sh` | 引导式安装所有缺失的部分 |
| `./scripts/setup.sh --dry-run` | 只报告有什么、缺什么，不做任何修改 |
| `./scripts/setup.sh --yes` | 全程不询问 |
| `./scripts/setup.sh --whisper small.en` | 安装另一个 whisper 模型 |
| `./scripts/setup.sh --api-only` | 不装本地模型，只检查有没有 API key |
| `./scripts/setup.sh --qwen` | 加上支持中文的 Qwen3-ASR 后端（约 1.6 GB） |

安装位置：`KOKORO_DIR`、`CUES_DIR`、`PI_VOICE_MODELS_DIR`、`PYTHON`。

## 使用

| 操作 | 效果 |
|---|---|
| 轻点耳机 | 开始录音，再点一次停止并发送（只监听 `NextTrack`：`Pause`/`Play` 是所有播放器都会发的，收下它们就会莫名其妙开始录音；需要的话用 `PI_VOICE_EARBUD_KEYS` 加回来） |
| 连按两次 `Enter` | 用键盘开始录音（输入框为空时） |
| 录音时按 `Enter` | 接受转写并插入输入框 |
| 录音时按 `Escape` | 丢弃这段录音 |
| 它正在说话时按 `Enter` 或 `ctrl+shift+s` | 停止播放（`ctrl+s` 是 pi 的保存快捷键） |
| 提交任何提问 | 也会停止播放 |

轻点耳机时，转写结果直接发给模型，因为你可能看不到输入框——提示音「listening」的意思是*现在可以说话*。用键盘听写则插入到输入框里，方便发送前修改。

| 命令 | 作用 |
|---|---|
| `/voice` | 切换录音状态 |
| `/voice-doctor` | 已解析的后端、模型、麦克风，以及哪个标签页会响应点击 |
| `/voice-backend [local\|whisper\|api-deepinfra\|auto]` | 显示或选择转写后端；会保存 |
| `/speak [on\|off]` | 切换或明确设置朗读开关 |
| `/speak status` | 音色、语速、语言、引擎、停止快捷键 |
| `/speak stop` | 立刻停止播放 |
| `/speak last` | 重读上一条回答 |
| `/speak rate [wpm]` | 每分钟词数，默认 200；会保存 |
| `/speak voice [名字]` | 列出引擎里的音色并选择，或直接指定 |
| `/speak zh [名字]` | 同上，针对中文音色 |
| `/speak news [名字]` | 朗读新闻、简报类回答的音色 |
| `/speak tech [名字]` | 朗读代码、工程类回答的音色 |
| `/speak uninstall` | 打印卸载命令 |

## 配置

全部通过环境变量配置；每一个都写在它所属扩展的文件头注释里。值得了解的几项：

| 变量 | 默认值 | 含义 |
|---|---|---|
| `PI_VOICE_REPLY_STYLE` | 开 | 附加在语音提问后的要求：用口语化、能念出来的方式回答；设为 `0` 则不加 |
| `PI_VOICE_MIN_DB` | `-40` | 静音阈值（dBFS）——低于此值的片段不会被转写 |
| `PI_VOICE_CUE_DELAY_MS` | `1000` | 念出「listening」之前先录音多久；设备慢就调大 |
| `PI_VOICE_EARBUD` | 开 | 设为 `0` 关闭耳机监听 |
| `PI_VOICE_BACKEND` | `auto` | `whisper-cli`、`qwen` 或 `api-deepinfra`（需要 `PI_VOICE_API_KEY`） |
| `PI_VOICE_LANG` | `en` | 给 whisper 和 API 用的语种提示；Qwen 后端不吃这个，它按每一段自动判定——中英混说就靠这个 |
| `PI_VOICE_QWEN_DIR` | `~/.pi/voice-qwen` | Qwen 后端使用的虚拟环境、sidecar 和模型权重 |
| `PI_SPEAK_VOICE` | `am_michael` | 朗读音色，例如 `af_heart`、`bm_george` |
| `PI_SPEAK_VOICE_ZH` | `zf_xiaoxiao` | 只要一个片段里出现中文就用这个音色——英文音色完全读不出中文，而中文音色读英文只是带口音 |
| `PI_SPEAK_VOICE_ES` | `ef_dora` | 检测到西班牙语的片段用这个音色，中英西混排的回复按句子切换（`/speak es` 可换） |
| `PI_SPEAK_VOICE_NEWS` | `af_heart` | 读起来像新闻报道的回答用这个音色；每条回答只从你的提问加第一段里判定一次 |
| `PI_SPEAK_VOICE_TECH` | `bm_george` | 读起来像工程内容的回答用这个音色；带代码块的回答也会切到它 |
| `PI_SPEAK_RATE` | `200` | 每分钟词数 |
| `PI_SPEAK_PLAYER` | `ffplay` | 播放进程；有 ffmpeg 时用 `ffplay`，每段启动比 `afplay` 快约 0.7 秒，后者是兼底 |
| `PI_SPEAK_STOP_KEY` | `ctrl+shift+s` | 停止播放的快捷键；不动 `ctrl+s`，因为 pi 已经把它绑给了保存模型和思考设置 |
| `PI_SPEAK_ONLY_VOICE` | 开 | 设为 `0` 时所有回答都朗读，包括对键盘提问的回答 |
| `PI_SPEAK` | 开 | 设为 `0` 时启动即为关闭朗读 |
| `PI_SPEAK_FOCUS` | 开 | 设为 `0` 时后台会话也会朗读 |

用 `/voice-backend`、`/speak voice`、`/speak news`、`/speak tech` 和 `/speak rate` 做出的选择保存在 `~/.pi/agent/voice-*.json` 里——直接编辑这些文件，下一次回答就会用新值，不需要 reload。

### 中文与混说语音

whisper 的本地模型要么只懂英文（默认的 `base.en`），要么必须先告诉它语种——而一句话里在普通话、粤语、英文、马来语之间来回切换时，后者就会失效。`./scripts/setup.sh --qwen` 改为安装 Qwen3-ASR-0.6B：30 种语言、22 种中文方言，并且每一段自动判定语种，什么都不用声明。它通过 MLX 在本地常驻进程里跑，占约 1.6 GB 磁盘和 2 GB 内存，在 M 系列笔记本上大约四倍实时，并且永远不会被自动选中——用 `/voice-backend qwen` 或 `PI_VOICE_BACKEND=qwen` 显式选用。

## 限制

**仅支持 macOS，而且只在 macOS 上测试过。** 原因在耳机点击这条路径：它靠流式读取 `/usr/bin/log` 里 `mediaremoted` 的 AVRCP 命令，而这两样只有 macOS 才有，Windows 和 Linux 上没有对应实现。两个系统都没有实际跑过，所以耳机功能是「仅限 macOS」，而不是「还没验证」：在其他系统上只能用连按两次 `Enter`，朗读也会因播放依赖 `ffplay` 或 `afplay` 而保持空闲。录音部分倒是为 Windows（`dshow`）和 Linux（`pulse`）接好了路径，但同样没有测过。

同一时间只能有一段录音：播放和听写通过锁文件共用麦克风，所以录音会打断朗读，而这条回答保持静默，之后可以用 `/speak last` 重读。只有当前聚焦的 pi 标签页会朗读或响应耳机点击——`PI_SPEAK_FOCUS=0` 可以解除朗读的这条限制。

## 安全

以你本人的权限作为普通代码运行，只在录音时访问麦克风。运行期不访问网络，除非你配置了转写 API；没有任何遥测。威胁模型、涉及的全部资源，以及如何审计：见 [SECURITY.md](SECURITY.md)。

## 开发

```bash
npm install
npm test    # 40 个测试：音量计算、提示音过滤、分块、提问格式、主题判定
```

## 卸载

```bash
pi remove <你安装时用的来源>      # 例如 git:github.com/zshanhui/pi-voice
rm -rf ~/.pi/voice-kokoro ~/.pi/voice-cues ~/.pi/agent/voice-output.json
```

## 许可证

MIT
