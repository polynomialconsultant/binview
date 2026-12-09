"""binview - a self-contained LS-DYNA binout reader, math engine and GUI plotter."""
from .reader import Binout, BinoutError
from .curve import Curve

__all__ = ["Binout", "BinoutError", "Curve"]
__version__ = "0.1.0"
