# WI Chat Binder - 世界书聊天绑定器

将世界书（World Info）条目与特定聊天记录绑定，切换聊天时自动启用/禁用对应条目。

## 功能

- ✅ 将世界书条目绑定到指定聊天记录
- ✅ 切换聊天时自动启用绑定条目、禁用其他聊天的条目
- ✅ 未绑定的条目不受影响
- ✅ 一个条目可以绑定到多个聊天
- ✅ 提供 Slash 命令：`/wcb-apply`、`/wcb-list`

## 安装

### 方法一：通过 SillyTavern 扩展安装器
1. 把本仓库上传到 GitHub
2. 在 SillyTavern 中点击 Extensions → Install Extension
3. 粘贴仓库链接

### 方法二：手动安装
1. 将 `wi-chat-binder` 文件夹复制到：
   `SillyTavern/data/<你的用户名>/extensions/third-party/wi-chat-binder/`
   或者：
   `SillyTavern/public/scripts/extensions/third-party/wi-chat-binder/`
2. 重启 SillyTavern

## 使用方法

1. 打开一个聊天记录
2. 在 Extensions 面板中找到 **WI Chat Binder**
3. 展开世界书，勾选需要绑定到当前聊天的条目
4. 切换到其他聊天时，条目会自动切换

## 注意事项

- 需要 SillyTavern 1.12.0+
- 条目通过 UID（内部编号）识别，如果重建世界书可能需要重新绑定
