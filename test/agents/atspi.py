#!/usr/bin/env python3
"""Reads the running Herdr app's AT-SPI tree over D-Bus, the way a screen reader or an accessibility test does.

Runs inside the harness container, on the session bus `dbus-run-session` started there. python3-dbus is the only client:
the tree is read through the accessibility bus the session bus names, with no GObject introspection.

usage:
  atspi.py enable                  switches the session's accessibility on; run it before the app starts
  atspi.py find <name> [seconds]   waits up to `seconds` (default 15) for buttons named <name>; succeeds only when the
                                   tree holds exactly one, and prints its extents in the window as "x y width height"
  atspi.py press <name>            finds the one button named <name> and runs its first AT-SPI action, as a screen
                                   reader's "press" does, with no pointer
  atspi.py named <name> [seconds]  waits up to `seconds` for a node of any role named <name>; succeeds when the tree
                                   holds at least one
"""
import sys
import time

import dbus

PUSH_BUTTON = 43
ACCESSIBLE = "org.a11y.atspi.Accessible"
ACTION = "org.a11y.atspi.Action"
COMPONENT = "org.a11y.atspi.Component"
PROPERTIES = "org.freedesktop.DBus.Properties"
ROOT = ("org.a11y.atspi.Registry", "/org/a11y/atspi/accessible/root")
WINDOW_COORDINATES = 1
MAX_DEPTH = 60
FIND_SECONDS = 15
# Every D-Bus call carries this deadline, so one unresponsive application cannot hold a poll past the wait it serves.
CALL_SECONDS = 2
# How many times `find` looks a button up again when it vanished before its extents were read.
FIND_TRIES = 5
POLL_SECONDS = 0.5


def session_accessibility_bus():
    """Returns the D-Bus object that holds the session's accessibility status.

    :returns: The proxy for org.a11y.Bus on the session bus.
    :raises dbus.DBusException: When no accessibility bus service is installed for the session.
    """
    return dbus.SessionBus().get_object("org.a11y.Bus", "/org/a11y/bus", introspect=False)


def enable():
    """Tells the session that assistive technology is running, so toolkits publish their trees.

    :raises dbus.DBusException: When the session has no accessibility bus or refuses the change.
    """
    status = dbus.Interface(session_accessibility_bus(), PROPERTIES)
    for key in ("IsEnabled", "ScreenReaderEnabled"):
        status.Set("org.a11y.Status", key, dbus.Boolean(True, variant_level=1), timeout=CALL_SECONDS)


def accessibility_connection():
    """Connects to the accessibility bus the session bus names.

    :returns: A connection on which every application's accessible objects can be reached; the caller closes it.
    :raises dbus.DBusException: When the session bus does not answer with the accessibility bus's address.
    """
    address = session_accessibility_bus().GetAddress(dbus_interface="org.a11y.Bus", timeout=CALL_SECONDS)
    return dbus.bus.BusConnection(address)


def walk(connection, name, path, depth=0):
    """Yields every node below an accessible object, itself first, parents before children.

    A node that disappears or stops answering while the tree is read is left out together with what is below it.

    :param connection: The accessibility bus connection.
    :param str name: The bus name of the application that owns the object.
    :param str path: The object's path.
    :param int depth: How deep the object is in the tree.
    :returns: An iterator of (bus name, path, role number, accessible name) tuples.
    """
    try:
        obj = connection.get_object(name, path, introspect=False)
        accessible = dbus.Interface(obj, ACCESSIBLE)
        role = int(accessible.GetRole(timeout=CALL_SECONDS))
        try:
            label = str(dbus.Interface(obj, PROPERTIES).Get(ACCESSIBLE, "Name", timeout=CALL_SECONDS))
        except dbus.DBusException:
            label = ""
        children = accessible.GetChildren(timeout=CALL_SECONDS) if depth < MAX_DEPTH else []
    except dbus.DBusException:
        return
    yield str(name), str(path), role, label
    for child_name, child_path in children:
        yield from walk(connection, str(child_name), child_path, depth + 1)


def buttons_named(connection, name):
    """Lists the push buttons whose accessible name is exactly the given one.

    :param connection: The accessibility bus connection.
    :param str name: The accessible name to match.
    :returns: The matching (bus name, path) pairs, and the (bus name, path, role) of every other node that carries the
        name, for the report.
    """
    found, others = [], []
    for bus_name, path, role, label in walk(connection, *ROOT):
        if label != name:
            continue
        if role == PUSH_BUTTON:
            found.append((bus_name, path))
        else:
            others.append((bus_name, path, role))
    return found, others


def describe_tree(connection):
    """Lists the buttons and named nodes the tree holds, for a message that says what a search found instead.

    :param connection: The accessibility bus connection.
    :returns: A string naming each push button and each other node that has an accessible name.
    """
    nodes = [f"role {role} {label!r}" for _, _, role, label in walk(connection, *ROOT) if role == PUSH_BUTTON or label]
    return "; ".join(nodes) if nodes else "no node with a role of button or a name"


def find_one_button(connection, name, seconds):
    """Waits for the tree to hold buttons of that name and requires exactly one.

    Polls until a match shows or the deadline passes, so a tree that is still being built, or a poll that fails, is
    tried again.

    :param connection: The accessibility bus connection.
    :param str name: The accessible name of the button.
    :param float seconds: How long to wait for the first match.
    :returns: The one button's (bus name, path) pair, or None after printing what the tree held instead.
    """
    deadline = time.monotonic() + seconds
    found, others = [], []
    while True:
        try:
            found, others = buttons_named(connection, name)
        except dbus.DBusException as error:
            print(f"reading the tree failed: {error}", file=sys.stderr)
        if found or time.monotonic() >= deadline:
            break
        time.sleep(POLL_SECONDS)
    if len(found) == 1:
        return found[0]
    print(f"expected exactly one button named {name!r}, found {len(found)}", file=sys.stderr)
    if others:
        print(f"nodes with that name that are not buttons: {others}", file=sys.stderr)
    print(f"the tree holds: {describe_tree(connection)}", file=sys.stderr)
    return None


def find_extents(connection, name, seconds):
    """Prints the one button's extents in window coordinates.

    A view that redraws while it is asked (a running clock in it) can replace the button between the lookup and the
    extents, and the bus then names an object it no longer has; the button is looked up again, up to `FIND_TRIES` times.

    :param connection: The accessibility bus connection.
    :param str name: The accessible name of the button.
    :param float seconds: How long each lookup waits for the first match.
    :returns: 0 once the extents are printed, 1 when no one button of that name is found or it keeps vanishing.
    """
    for attempt in range(FIND_TRIES):
        button = find_one_button(connection, name, seconds)
        if button is None:
            return 1
        obj = connection.get_object(button[0], button[1], introspect=False)
        try:
            extents = dbus.Interface(obj, COMPONENT).GetExtents(dbus.UInt32(WINDOW_COORDINATES), timeout=CALL_SECONDS)
        except dbus.DBusException as error:
            print(f"the button {name!r} vanished before its extents were read (try {attempt + 1}): {error}", file=sys.stderr)
            time.sleep(POLL_SECONDS)
            continue
        print(" ".join(str(int(value)) for value in extents))
        return 0
    return 1


def wait_for_name(connection, name, seconds):
    """Waits for the tree to hold a node of any role with that accessible name.

    :param connection: The accessibility bus connection.
    :param str name: The accessible name.
    :param float seconds: How long to wait.
    :returns: True once a node holds the name; False after printing what the tree held instead.
    """
    deadline = time.monotonic() + seconds
    while True:
        try:
            if any(label == name for _, _, _, label in walk(connection, *ROOT)):
                return True
        except dbus.DBusException as error:
            print(f"reading the tree failed: {error}", file=sys.stderr)
        if time.monotonic() >= deadline:
            break
        time.sleep(POLL_SECONDS)
    print(f"no node named {name!r}; the tree holds: {describe_tree(connection)}", file=sys.stderr)
    return False


def seconds_from(argv):
    """Reads the optional wait of the `find` command.

    :param list argv: The command line after the program's name.
    :returns: The seconds to wait, or None when the argument is not a number.
    """
    if len(argv) < 3:
        return FIND_SECONDS
    try:
        return float(argv[2])
    except ValueError:
        return None


def main(argv):
    """Runs one command of the usage above.

    :param list argv: The command line after the program's name.
    :returns: The process exit status: 0 when the command held, 1 when the button is not one, 2 for a bad command line.
    """
    command = argv[0] if argv else ""
    if command == "enable":
        enable()
        return 0
    seconds = seconds_from(argv)
    if command not in ("find", "press", "named") or len(argv) < 2 or seconds is None:
        print(__doc__, file=sys.stderr)
        return 2
    connection = accessibility_connection()
    try:
        if command == "named":
            return 0 if wait_for_name(connection, argv[1], seconds) else 1
        if command == "find":
            return find_extents(connection, argv[1], seconds)
        button = find_one_button(connection, argv[1], seconds)
        if button is None:
            return 1
        obj = connection.get_object(button[0], button[1], introspect=False)
        action = dbus.Interface(obj, ACTION)
        if not action.DoAction(0, timeout=CALL_SECONDS):
            print(f"the button {argv[1]!r} refused its action {action.GetName(0, timeout=CALL_SECONDS)!r}", file=sys.stderr)
            return 1
        return 0
    finally:
        connection.close()


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
