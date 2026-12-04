import {useCallback, useEffect, useRef, useState} from 'react';
import {
  Keyboard,
  ScrollView,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import {atLatest, locateRow, restoreY, type ChatPosition, type RowBox} from './reading';
import {phone} from './store';

type ScrollEvent = NativeSyntheticEvent<NativeScrollEvent>;

export function useChatPosition(
  mac: string,
  storageKey: string,
  focused: boolean,
  tail: string,
  searching = false,
) {
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [initial] = useState(() => phone.get<ChatPosition>(storageKey, atLatest));
  const position = useRef(initial);
  const boxes = useRef(new Map<string, RowBox>()).current;
  const moving = useRef(false);
  const visible = useRef(focused);
  visible.current = focused;
  const frame = useRef(0);
  const lastTail = useRef(tail);
  const [away, setAway] = useState(!initial.follow);
  const [unread, setUnread] = useState(!!initial.unread);

  const restore = useCallback(() => {
    cancelAnimationFrame(frame.current);
    if (!visible.current || moving.current) return;
    frame.current = requestAnimationFrame(() => {
      if (!visible.current || moving.current) return;
      if (position.current.follow) scroll.current?.scrollToEnd({animated: false});
      else
        scroll.current?.scrollTo({
          y: Math.max(0, restoreY(position.current, boxes)),
          animated: false,
        });
    });
  }, [boxes]);
  const pendingReveal = useRef<string | undefined>(undefined);
  const revealUntil = useRef(0);
  const reveal = useCallback(
    (id: string) => {
      pendingReveal.current = id;
      revealUntil.current = Date.now() + 400;
      const box = boxes.get(id);
      if (!box) return;
      moving.current = false;
      position.current = {
        follow: false,
        y: box.y,
        turn: id,
        within: 0,
        unread: position.current.unread,
      };
      setAway(true);
      cancelAnimationFrame(frame.current);
      scroll.current?.scrollTo({y: Math.max(0, box.y - 8), animated: true});
    },
    [boxes],
  );
  const measure = useCallback(
    (id: string, box: RowBox) => {
      const prev = boxes.get(id);
      boxes.set(id, box);
      if (pendingReveal.current === id) {
        if (!prev) {
          reveal(id);
          return;
        }
        if (Date.now() <= revealUntil.current && Math.abs(prev.y - box.y) > 2) {
          position.current = {...position.current, y: box.y, within: 0};
          scroll.current?.scrollTo({y: Math.max(0, box.y - 8), animated: false});
          return;
        }
        if (Date.now() > revealUntil.current) pendingReveal.current = undefined;
      }
      if (id === position.current.turn) restore();
    },
    [boxes, restore, reveal],
  );
  const save = useCallback(() => {
    phone.saveReading(mac, storageKey, position.current);
  }, [mac, storageKey]);
  useEffect(() => {
    if (focused) restore();
    return () => cancelAnimationFrame(frame.current);
  }, [focused, restore]);
  useEffect(() => () => save(), [save]);
  useEffect(() => {
    if (lastTail.current !== tail && !position.current.follow) {
      position.current = {...position.current, unread: true};
      setUnread(true);
    }
    lastTail.current = tail;
  }, [tail]);
  function observe(e: ScrollEvent) {
    if (!moving.current || !visible.current) return;
    const {contentOffset, contentSize, layoutMeasurement} = e.nativeEvent;
    const y = Math.max(0, contentOffset.y);
    if (contentSize.height - layoutMeasurement.height - y < 24) {
      position.current = atLatest;
      setAway(false);
      setUnread(false);
    } else {
      setAway(true);
      position.current = {...locateRow(y, boxes), unread: position.current.unread};
    }
  }
  function begin() {
    cancelAnimationFrame(frame.current);
    moving.current = true;
  }
  function end(e: ScrollEvent) {
    observe(e);
    moving.current = false;
    save();
  }
  const scrollToEnd = useCallback(
    (animated: boolean) => {
      moving.current = false;
      position.current = atLatest;
      setUnread(false);
      setAway(false);
      save();
      cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(() => {
        if (!visible.current || moving.current) return;
        scroll.current?.scrollToEnd({animated});
      });
    },
    [save],
  );
  useEffect(() => {
    if (!focused || searching || typeof Keyboard?.addListener !== 'function') return;
    const onShow = () => scrollToEnd(true);
    const willShow = Keyboard.addListener('keyboardWillShow', onShow);
    const didShow = Keyboard.addListener('keyboardDidShow', onShow);
    return () => {
      willShow.remove();
      didShow.remove();
    };
  }, [focused, searching, scrollToEnd]);
  function latest() {
    moving.current = false;
    position.current = atLatest;
    setUnread(false);
    setAway(false);
    save();
    cancelAnimationFrame(frame.current);
    scroll.current?.scrollToEnd({animated: true});
  }
  return {scroll, measure, restore, reveal, begin, observe, end, unread, away, latest};
}
