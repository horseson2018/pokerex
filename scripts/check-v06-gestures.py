"""Exercise a Release detail page containing a visible long code line and another pane."""
import argparse
import json
import math
import subprocess
import time

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--udid', required=True)
parser.add_argument('--axe', required=True)
parser.add_argument('--code-prefix', required=True)
parser.add_argument('--chip-id', required=True, help='test ID of a visible sibling pane chip')
args = parser.parse_args()


def ax(*command):
    return subprocess.check_output([args.axe, *map(str, command), '--udid', args.udid],
                                   text=True, timeout=20)


def nodes():
    def walk(node):
        if isinstance(node, list):
            for child in node:
                yield from walk(child)
        elif isinstance(node, dict):
            yield node
            yield from walk(node.get('children', []))
    return list(walk(json.loads(ax('describe-ui'))))


def find_id(test_id):
    return next(n for n in nodes() if n.get('AXUniqueId') == test_id)


def code():
    return next(n['frame'] for n in nodes() if (n.get('AXLabel') or '').startswith(args.code_prefix))


def tap_top(frame):
    ax('tap', '-x', frame['x'] + frame['width'] / 2, '-y', frame['y'] + 1.5)


view = find_id('chat.code.scroll')['frame']
y = view['y'] + view['height'] / 2
left, right = view['x'] + 16, view['x'] + view['width'] - 16
line = code()
assert line['width'] > view['width'] + 32
swipes = math.ceil(line['width'] / (right - left)) + 1
for start, end in [(left, right), (right, left)]:
    for _ in range(swipes):
        line = code()
        if start == left and line['x'] >= view['x'] - 1:
            break
        if start == right and line['x'] + line['width'] <= view['x'] + view['width'] + 1:
            break
        ax('swipe', '--start-x', start, '--start-y', y, '--end-x', end,
           '--end-y', y, '--duration', 0.32)
    line = code()
    if start == left:
        origin = line['x']
        assert abs(origin - view['x']) <= 1, line
    else:
        assert line['x'] < origin - 32, line
        assert line['x'] + line['width'] <= view['x'] + view['width'] + 1, line

assert not any(n.get('AXUniqueId') == 'pane.switcher' for n in nodes())
ax('tap', '--id', 'detail.menu')
time.sleep(0.4)
ax('tap', '--id', 'contextMenu.item.detail.panes')
time.sleep(0.4)
assert any(n.get('AXLabel') == '切换窗格' for n in nodes())
ax('tap', '--label', '关闭')
time.sleep(0.4)
chip = find_id(args.chip_id)
frame = chip['frame']
assert frame['height'] >= 34, frame
tap_top(frame)
name = chip['AXLabel'].split('，')[0]
assert any(n.get('AXUniqueId') == 'nav.title' and n.get('AXLabel') == name for n in nodes()), name
print(json.dumps(dict(codeStartX=origin, codeEndX=line['x'], lineEnd=line['x'] + line['width'],
                      viewportEnd=view['x'] + view['width'],
                      chipHeight=frame['height'], switchedTo=name), ensure_ascii=False))

