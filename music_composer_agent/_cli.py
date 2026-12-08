"""共享的简体中文命令行帮助格式。"""

from __future__ import annotations

import argparse
import sys


class ChineseHelpFormatter(argparse.HelpFormatter):
    def _format_usage(self, usage, actions, groups, prefix):
        formatted = super()._format_usage(usage, actions, groups, prefix)
        return formatted.replace("usage:", "用法：", 1)

    def format_help(self):
        formatted = super().format_help()
        for heading in ("参数", "选项", "命令"):
            formatted = formatted.replace(f"{heading}:\n", f"{heading}：\n")
        return formatted


class ChineseArgumentParser(argparse.ArgumentParser):
    def __init__(self, *args, **kwargs):
        kwargs["formatter_class"] = ChineseHelpFormatter
        super().__init__(*args, **kwargs)
        self._positionals.title = "参数"
        self._optionals.title = "选项"
        for action in self._actions:
            if action.dest == "help":
                action.help = "显示此帮助信息并退出"

    def add_subparsers(self, **kwargs):
        kwargs.setdefault("title", "命令")
        return super().add_subparsers(**kwargs)

    def error(self, message):
        self.print_usage(sys.stderr)
        self.exit(2, f"{self.prog}: 错误：{message}\n")
