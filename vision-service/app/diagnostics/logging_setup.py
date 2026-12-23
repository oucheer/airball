"""日志初始化：控制台 + logs/vision-service.log（轮转）。"""
from __future__ import annotations

import logging
import sys
from logging.handlers import RotatingFileHandler
from pathlib import Path

from app.config.settings import log_dir


def setup_logging(level: str = "INFO", log_file_name: str = "vision-service.log") -> logging.Logger:
    directory = log_dir()
    directory.mkdir(parents=True, exist_ok=True)
    logger = logging.getLogger("aab.vision")
    logger.setLevel(getattr(logging, str(level).upper(), logging.INFO))
    logger.propagate = False
    if logger.handlers:
        return logger

    fmt = logging.Formatter(
        fmt="%(asctime)s.%(msecs)03d %(levelname)s [%(name)s] %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
    )
    stream_handler = logging.StreamHandler(stream=sys.stdout)
    stream_handler.setFormatter(fmt)
    stream_handler.setLevel(logger.level)
    logger.addHandler(stream_handler)

    try:
        file_handler = RotatingFileHandler(
            directory / log_file_name, maxBytes=2 * 1024 * 1024, backupCount=3, encoding="utf-8"
        )
        file_handler.setFormatter(fmt)
        file_handler.setLevel(logger.level)
        logger.addHandler(file_handler)
    except OSError as exc:  # 日志文件不可写时不影响服务运行
        logger.warning("无法写入日志文件 %s: %s", directory / log_file_name, exc)
    return logger
