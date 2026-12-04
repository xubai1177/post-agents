# 画布 MCP

外部 Agent 可以编写分镜、提供自己生成的图片，选择灵稿 AI 中的语音配置和音色，创建可编辑画布工程。未提供的分镜图片由软件配置的图片模型生成；配音使用所选语音服务，并进行画面时间检查。图片或配音失败时保留已生成内容，查询结果会返回警告和各画布配音状态。最终视频在应用中手动导出。

## 连接

先在灵稿 AI 中打开目标工作区，并配置所需的云语音；需要软件生成图片时还应配置图片模型。MCP 使用软件当前保存的工作区和服务配置，不需要额外创建工作区。生成图片和配音可能产生服务用量。

开发环境先执行 `npm install` 和 `npm run build`，将下例路径替换为项目的绝对路径：

Codex 的 `~/.codex/config.toml`：

```toml
[mcp_servers.linggao_canvas]
command = "/项目目录/node_modules/.bin/electron"
args = ["/项目目录", "--canvas-mcp"]
```

支持 stdio MCP 的客户端配置示例：

```json
{
  "mcpServers": {
    "linggao_canvas": {
      "command": "/项目目录/node_modules/.bin/electron",
      "args": ["/项目目录", "--canvas-mcp"]
    }
  }
}
```

Windows 开发环境中的 `command` 使用项目下 `node_modules/electron/dist/electron.exe` 的绝对路径。安装包中使用安装后的应用可执行文件作为 `command`，参数为 `["--canvas-mcp"]`。安装包尚需分别在 macOS 和 Windows 实测。

不要设置 `ELECTRON_RUN_AS_NODE`：MCP 必须运行在 Electron 环境中，才能使用应用的系统密钥存储和图片解码能力。

默认使用软件当前保存的工作区。如需固定到另一个已有工作区，可为 MCP 进程设置 `LINGGAO_WORKSPACE` 为该目录的绝对路径；这不会切换软件当前工作区。图片和语音服务仍使用软件设置。

## 工具

1. 调用 `get_canvas_generation_options`，查看图片模型是否配置、语音服务及可供选择的音色。使用 `search`、`offset` 和 `limit` 搜索或翻页，不会返回密钥。云语音是否有特定音色的使用权限由服务商决定。
2. Agent 根据用户需求编写完整分镜并选择语音，通过 `create_canvas_project` 提交。每个场景对应一张画布，`sticker` 是该节拍图片的生成描述，无图片时为 `""`。语音选择包含模式、语音配置 ID、音色 ID 和语速。本地系统语音仅支持 macOS。
3. 使用返回的任务编号调用 `get_canvas_generation_status`，直到任务结束。结果包含工程编号、待生成图片数量、配音状态和警告；失败时会尽量保留已保存的工程。
4. 生成结束后在对应工作区的画布工程列表打开工程，检查画面和配音，再决定是否导出视频。

## 外部图片

Agent 可在 `create_canvas_project` 的 `images` 数组中传入图片，格式示例：

```json
{
  "images": [
    { "sceneIndex": 0, "beatIndex": 0, "dataUrl": "data:image/png;base64,<完整图片数据>" }
  ]
}
```

索引从 0 开始，对应 `storyboard.scenes[sceneIndex].beats[beatIndex]`；该节拍的 `sticker` 仍须填写图片描述。支持 PNG、JPEG 和 WebP，单张原始数据最多 15 MiB、尺寸最多 4096 × 4096 且不超过 1600 万像素；最多 20 张，编码后的图片数据总计最多 30 MiB。图片直接传输给 MCP，无需共享本地路径；不能传远程 URL。已提供的图片不会再调用软件的图片模型，其他有图片描述的节拍仍使用软件生成，允许混用。

MCP 服务是单独的本机 Electron 进程，任务状态保存在当前连接的内存中；断开或重启服务会中断任务，已写入工作区的内容和生成记录会保留。为避免生成期间与编辑器发生冲突，请等任务结束后再打开或编辑该工程。
