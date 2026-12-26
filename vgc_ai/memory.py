"""Memoria del proceso (MB) en Linux, macOS y Windows, sin dependencias.

En Windows se usa GetProcessMemoryInfo (WorkingSetSize y PeakWorkingSetSize), equivalentes a VmRSS y ru_maxrss.
"""
from __future__ import annotations
import sys


def _windows() -> tuple[float, float]:
    import ctypes
    from ctypes import wintypes

    class Counters(ctypes.Structure):
        _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD),
                    ("PeakWorkingSetSize", ctypes.c_size_t), ("WorkingSetSize", ctypes.c_size_t),
                    ("QuotaPeakPagedPoolUsage", ctypes.c_size_t), ("QuotaPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t), ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                    ("PagefileUsage", ctypes.c_size_t), ("PeakPagefileUsage", ctypes.c_size_t)]

    c = Counters()
    c.cb = ctypes.sizeof(c)
    psapi = ctypes.WinDLL("psapi")
    kernel = ctypes.WinDLL("kernel32")
    kernel.GetCurrentProcess.restype = wintypes.HANDLE
    psapi.GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.POINTER(Counters), wintypes.DWORD]
    if not psapi.GetProcessMemoryInfo(kernel.GetCurrentProcess(), ctypes.byref(c), c.cb):
        return 0.0, 0.0
    mb = 1024 * 1024
    return round(c.WorkingSetSize / mb, 1), round(c.PeakWorkingSetSize / mb, 1)


def rss_mb() -> float:
    """Memoria residente actual."""
    if sys.platform == "win32":
        try:
            return _windows()[0]
        except Exception:
            return 0.0
    try:
        with open("/proc/self/status", encoding="utf8") as f:
            for line in f:
                if line.startswith("VmRSS:"):
                    return round(int(line.split()[1]) / 1024, 1)
    except OSError:
        pass
    return peak_mb()


def peak_mb() -> float:
    """Pico de memoria residente del proceso."""
    if sys.platform == "win32":
        try:
            return _windows()[1]
        except Exception:
            return 0.0
    try:
        import resource
        return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / (1024 * 1024 if sys.platform == "darwin" else 1024), 1)
    except Exception:
        return 0.0


def free_mb() -> float:
    """Memoria física disponible en el equipo. 0 si no se puede medir."""
    try:
        if sys.platform == "win32":
            import ctypes

            class Status(ctypes.Structure):
                _fields_ = [("length", ctypes.c_ulong), ("load", ctypes.c_ulong)] + \
                    [(k, ctypes.c_ulonglong) for k in ("total", "available", "page", "page_free", "virtual", "virtual_free", "extended")]
            s = Status()
            s.length = ctypes.sizeof(s)
            return round(s.available / 2 ** 20, 1) if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(s)) else 0.0
        with open("/proc/meminfo", encoding="utf8") as f:
            return next(round(int(line.split()[1]) / 1024, 1) for line in f if line.startswith("MemAvailable:"))
    except (OSError, StopIteration):
        return 0.0
