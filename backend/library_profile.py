# -*- coding: utf-8 -*-
"""书库画像 —— MyBooks Toolbox 外部工具后端。

统计全部经 Core API 读取，不直接访问 Calibre 数据库：
  all_book_ids()  取全库 id
  get_field_map() 按字段批量读取，只取统计需要的字段
统计在 calibre 线程池执行，结果缓存 10 秒，避免阻塞 IOLoop。
并发请求未命中缓存时串行化，避免多个请求同时做一次全量扫描。
"""
import collections
import datetime
import logging
import threading
import time

from webserver.handlers.base import BaseHandler, js, auth
from webserver.toolbox.base_tool import BaseTool

# 广告 / 引流类标签关键词，命中即视为水印标签
JUNK_PAT = ("雅书", "yabook", "分享", "索搜", "搜索", "free", "微信", "公众号：一周研习社")
SEG_SIZE = 150
TOP_TAGS = 20
TOP_AUTHORS = 20
AUTHOR_POOL = 25
AUTHOR_EXCLUDE = ("佚名", "unknown", "未知")
TOP_BOOKS = 24
RECENT_N = 12
# 缓存时长：只用来挡住「连点刷新」，不牺牲数据新鲜度。
# 全库 745 本约 0.3-0.6 秒，10 秒足够合并并发请求，改完书库最多等 10 秒。
CACHE_TTL = 10

_cache = {"at": 0.0, "data": None, "used": 0.0}
# 未命中缓存时串行计算：多个视图同时打开不会触发多次全量扫描
_compute_lock = threading.Lock()


def _is_junk(tag):
    low = (tag or "").lower()
    return any(k.lower() in low for k in JUNK_PAT)


def _cache_fresh(now):
    return _cache["data"] is not None and now - _cache["at"] < CACHE_TTL


def _cached_payload(now):
    """缓存命中的返回体：附上本次命中的真实年龄，供前端如实标注数据来源。"""
    logging.debug("[library_profile] stats cache hit")
    data = dict(_cache["data"])
    data.update({
        "cached": True,
        "compute_ms": round(_cache["used"] * 1000),
        "cache_age": round(now - _cache["at"], 1),
        "cache_ttl": CACHE_TTL,
    })
    return data


class LibraryProfile(BaseTool):
    service_item_name = "书库画像"

    @staticmethod
    def info():
        return {
            "tool_id": "library_profile",
            "name": "书库画像",
            "description": "书库统计画像：画像速读、规模、评分分布、质量分层、标签与作者排行、入库趋势",
            "revision": "1.2.1",
            "author": "AOC",
            "publish_date": "2026-12-09",
            "repo_url": "https://github.com/xxjxue/mybooks-library-profile",
        }

    def build_stats(self):
        """入口：命中缓存直接返回；未命中时串行计算，避免并发重复全量扫描。"""
        now = time.monotonic()
        if _cache_fresh(now):
            return _cached_payload(now)

        with _compute_lock:
            now = time.monotonic()
            if _cache_fresh(now):
                # 等锁期间已有别的请求算完
                return _cached_payload(now)
            t0 = time.monotonic()
            data = self._stats_uncached()
            used = time.monotonic() - t0
            _cache["data"] = data
            _cache["at"] = time.monotonic()
            _cache["used"] = used
            logging.info(
                "[library_profile] stats computed: %d books in %.0fms",
                data["total"], used * 1000,
            )
            out = dict(data)
            out.update({
                "cached": False,
                "compute_ms": round(used * 1000),
                "cache_age": 0.0,
                "cache_ttl": CACHE_TTL,
            })
            return out

    def _stats_uncached(self):
        cal = self.api.calibre
        ids = cal.all_book_ids()
        total = len(ids)
        rows = []
        tag_counter = collections.Counter()
        author_counter = collections.Counter()

        if ids:
            rating_map = cal.get_field_map("rating", ids)
            tags_map = cal.get_field_map("tags", ids)
            authors_map = cal.get_field_map("authors", ids)
            comments_map = cal.get_field_map("comments", ids)
            for bid in ids:
                tags = [str(t) for t in (tags_map.get(bid) or ())]
                authors = [str(a) for a in (authors_map.get(bid) or ())]
                try:
                    rating = int(rating_map.get(bid) or 0)
                except (TypeError, ValueError):
                    rating = 0
                rows.append({
                    "id": bid,
                    "authors": authors,
                    "tags": tags,
                    "rating": rating,
                    "has_comments": bool((comments_map.get(bid) or "").strip()),
                })
                for t in tags:
                    tag_counter[t] += 1
                for a in authors:
                    author_counter[a] += 1

        rated_rows = [r for r in rows if r["rating"] > 0]
        rated = len(rated_rows)
        avg = round(sum(r["rating"] for r in rated_rows) / rated, 2) if rated else 0.0
        hi8 = sum(1 for r in rated_rows if r["rating"] >= 8)
        hi9 = sum(1 for r in rated_rows if r["rating"] >= 9)

        dist_counter = collections.Counter(r["rating"] for r in rated_rows)
        rating_dist = [{"score": s, "count": dist_counter.get(s, 0)} for s in range(10, 0, -1)]

        no_tag = sum(1 for r in rows if not r["tags"])
        junk = sum(1 for r in rows if any(_is_junk(t) for t in r["tags"]))
        no_comments = sum(1 for r in rows if not r["has_comments"])

        max_id = max(ids) if ids else 0

        # 一次性分桶，避免对每个分段都全量过滤一次（段数 × 全库）
        buckets = collections.defaultdict(list)
        for r in rows:
            buckets[(r["id"] - 1) // SEG_SIZE].append(r)

        segments = []
        lo = 1
        while lo <= max_id:
            seg = buckets.get((lo - 1) // SEG_SIZE, [])
            seg_rated = [r for r in seg if r["rating"] > 0]
            seg_hi8 = sum(1 for r in seg_rated if r["rating"] >= 8)
            segments.append({
                "label": "%d-%d" % (lo, lo + SEG_SIZE - 1),
                "n": len(seg),
                "rated": len(seg_rated),
                "avg": round(sum(r["rating"] for r in seg_rated) / len(seg_rated), 2) if seg_rated else 0.0,
                "hi8": seg_hi8,
                "hi8pct": round(seg_hi8 / len(seg_rated) * 100, 1) if seg_rated else 0.0,
                "notag": sum(1 for r in seg if not r["tags"]),
                "junk": sum(1 for r in seg if any(_is_junk(t) for t in r["tags"])),
            })
            lo += SEG_SIZE

        top_books = sorted(
            [r for r in rows if r["rating"] >= 9],
            key=lambda r: (-r["rating"], r["id"]),
        )[:TOP_BOOKS]

        recent = sorted(rows, key=lambda r: r["id"], reverse=True)[:RECENT_N]

        need_titles = sorted({r["id"] for r in top_books} | {r["id"] for r in recent})
        titles = cal.get_field_map("title", need_titles) if need_titles else {}

        def title_of(row):
            return str(titles.get(row["id"]) or "").strip()

        top_authors = [
            (n, c) for n, c in author_counter.most_common(AUTHOR_POOL)
            if n.strip().lower() not in AUTHOR_EXCLUDE
        ][:TOP_AUTHORS]

        data = {
            "generated_at": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "total": total,
            "authors": len(author_counter),
            "tags": len(tag_counter),
            "rated": rated,
            "rated_pct": round(rated / total * 100, 1) if total else 0.0,
            "avg": avg,
            "hi8": hi8,
            "hi8_pct_of_rated": round(hi8 / rated * 100, 1) if rated else 0.0,
            "hi9": hi9,
            "no_tag": no_tag,
            "junk": junk,
            "no_comments": no_comments,
            "rating_dist": rating_dist,
            "segments": segments,
            "top_tags": [{"name": n, "count": c} for n, c in tag_counter.most_common(TOP_TAGS)],
            "top_authors": [{"name": n, "count": c} for n, c in top_authors],
            "top_books": [
                {"id": r["id"], "title": title_of(r), "authors": r["authors"], "rating": r["rating"]}
                for r in top_books
            ],
            "recent": [
                {"id": r["id"], "title": title_of(r), "authors": r["authors"], "tags": r["tags"]}
                for r in recent
            ],
            "junk_pattern": list(JUNK_PAT),
        }

        return data


class StatsHandler(BaseHandler):
    @js
    @auth
    async def get(self):
        try:
            tool = LibraryProfile()
            tool.db = self.calibre_db
            data = await self.run_calibre_read_async(tool.build_stats)
        except Exception as err:
            logging.exception("[library_profile] 统计失败")
            return {"err": "stats.failed", "msg": str(err)}
        return {"err": "ok", "data": data}
