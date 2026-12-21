#!/usr/bin/env python3
"""Owns the X display's CLIPBOARD selection and serves several MIME types at once, as a file manager does.

xclip serves one type per process, so it cannot put a copied file's icon (image/png) and the file's address
(text/uri-list) on the clipboard together, which is what a file manager's copy holds. This script talks to the X server
through libX11 with ctypes (python3 and libX11 are in the image; nothing is installed) and answers the ICCCM
conversion requests for TARGETS and for each type it was given, until another program takes the selection.

usage: clipboard-owner.py <mime>=<file> [<mime>=<file> ...]
  Prints "owning" once the selection is the script's, then serves until it is cleared; run it in the background.
"""
import ctypes
import sys

SELECTION_CLEAR = 29
SELECTION_REQUEST = 30
SELECTION_NOTIFY = 31
XA_ATOM = 4
PROP_MODE_REPLACE = 0
CURRENT_TIME = 0
NONE = 0


class SelectionRequest(ctypes.Structure):
    """XSelectionRequestEvent: a program asks the owner to convert the selection to a type."""

    _fields_ = [
        ("type", ctypes.c_int),
        ("serial", ctypes.c_ulong),
        ("send_event", ctypes.c_int),
        ("display", ctypes.c_void_p),
        ("owner", ctypes.c_ulong),
        ("requestor", ctypes.c_ulong),
        ("selection", ctypes.c_ulong),
        ("target", ctypes.c_ulong),
        ("property", ctypes.c_ulong),
        ("time", ctypes.c_ulong),
    ]


class SelectionNotify(ctypes.Structure):
    """XSelectionEvent: the owner's answer to a request."""

    _fields_ = [
        ("type", ctypes.c_int),
        ("serial", ctypes.c_ulong),
        ("send_event", ctypes.c_int),
        ("display", ctypes.c_void_p),
        ("requestor", ctypes.c_ulong),
        ("selection", ctypes.c_ulong),
        ("target", ctypes.c_ulong),
        ("property", ctypes.c_ulong),
        ("time", ctypes.c_ulong),
    ]


class Event(ctypes.Union):
    """XEvent: the union every event is read into, 24 longs wide."""

    _fields_ = [("type", ctypes.c_int), ("request", SelectionRequest), ("notify", SelectionNotify), ("pad", ctypes.c_long * 24)]


def load_x11():
    """Loads libX11 and declares the argument and result types of the calls this script makes.

    :returns: The ctypes library handle.
    """
    x11 = ctypes.CDLL("libX11.so.6")
    x11.XOpenDisplay.restype = ctypes.c_void_p
    x11.XOpenDisplay.argtypes = [ctypes.c_char_p]
    x11.XDefaultRootWindow.restype = ctypes.c_ulong
    x11.XDefaultRootWindow.argtypes = [ctypes.c_void_p]
    x11.XCreateSimpleWindow.restype = ctypes.c_ulong
    x11.XCreateSimpleWindow.argtypes = [ctypes.c_void_p, ctypes.c_ulong] + [ctypes.c_int] * 2 + [ctypes.c_uint] * 3 + [ctypes.c_ulong] * 2
    x11.XInternAtom.restype = ctypes.c_ulong
    x11.XInternAtom.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int]
    x11.XSetSelectionOwner.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_ulong]
    x11.XGetSelectionOwner.restype = ctypes.c_ulong
    x11.XGetSelectionOwner.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
    x11.XNextEvent.argtypes = [ctypes.c_void_p, ctypes.POINTER(Event)]
    x11.XChangeProperty.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_int, ctypes.c_int, ctypes.c_void_p, ctypes.c_int]
    x11.XSendEvent.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_int, ctypes.c_long, ctypes.POINTER(Event)]
    x11.XFlush.argtypes = [ctypes.c_void_p]
    return x11


def parse_arguments(arguments):
    """Reads the `<mime>=<file>` arguments.

    :param arguments: The command line's arguments after the script's name.
    :returns: A dict from each MIME type to the bytes of its file.
    :raises SystemExit: When an argument is not `<mime>=<file>` or no argument was given.
    """
    served = {}
    for argument in arguments:
        mime, separator, path = argument.partition("=")
        if separator == "" or mime == "" or path == "":
            raise SystemExit("usage: clipboard-owner.py <mime>=<file> [<mime>=<file> ...]")
        with open(path, "rb") as handle:
            served[mime] = handle.read()
    if not served:
        raise SystemExit("usage: clipboard-owner.py <mime>=<file> [<mime>=<file> ...]")
    return served


def answer(x11, display, request, targets, data):
    """Answers one conversion request: writes the property on the requestor's window and sends SelectionNotify.

    :param x11: The libX11 handle.
    :param display: The display connection.
    :param request: The SelectionRequest event.
    :param targets: A dict from each served type's atom to its name.
    :param data: A dict from each served type's name to its bytes.
    """
    target = request.target
    property_atom = request.property or target
    reply_property = property_atom
    if target == x11.targets_atom:
        atoms = (ctypes.c_long * (len(targets) + 1))(x11.targets_atom, *targets.keys())
        x11.XChangeProperty(display, request.requestor, property_atom, XA_ATOM, 32, PROP_MODE_REPLACE, ctypes.byref(atoms), len(atoms))
    elif target in targets:
        content = data[targets[target]]
        buffer = ctypes.create_string_buffer(content, len(content))
        x11.XChangeProperty(display, request.requestor, property_atom, target, 8, PROP_MODE_REPLACE, ctypes.byref(buffer), len(content))
    else:
        reply_property = NONE
    reply = Event()
    reply.notify.type = SELECTION_NOTIFY
    reply.notify.display = display
    reply.notify.requestor = request.requestor
    reply.notify.selection = request.selection
    reply.notify.target = target
    reply.notify.property = reply_property
    reply.notify.time = request.time
    x11.XSendEvent(display, request.requestor, 0, 0, ctypes.byref(reply))
    x11.XFlush(display)


def main(arguments):
    """Takes the CLIPBOARD selection and serves it until another program takes it.

    :param arguments: The command line's arguments after the script's name.
    :returns: The exit status: 0 once the selection was cleared, 1 when the display or the selection could not be had.
    """
    data = parse_arguments(arguments)
    x11 = load_x11()
    display = x11.XOpenDisplay(None)
    if not display:
        print("clipboard-owner: no X display", file=sys.stderr)
        return 1
    window = x11.XCreateSimpleWindow(display, x11.XDefaultRootWindow(display), 0, 0, 1, 1, 0, 0, 0)
    clipboard = x11.XInternAtom(display, b"CLIPBOARD", 0)
    x11.targets_atom = x11.XInternAtom(display, b"TARGETS", 0)
    targets = {x11.XInternAtom(display, mime.encode(), 0): mime for mime in data}
    x11.XSetSelectionOwner(display, clipboard, window, CURRENT_TIME)
    if x11.XGetSelectionOwner(display, clipboard) != window:
        print("clipboard-owner: the selection was not taken", file=sys.stderr)
        return 1
    print("owning", flush=True)
    event = Event()
    while True:
        x11.XNextEvent(display, ctypes.byref(event))
        if event.type == SELECTION_CLEAR:
            return 0
        if event.type == SELECTION_REQUEST:
            answer(x11, display, event.request, targets, data)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
