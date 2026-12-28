import { describe, expect, it } from 'vitest';
import {
  buildToastXml,
  hasContent,
  isCallText,
  isInFolder,
  isTelegramPopup,
  isZaloPopup,
  newsFromTitle,
  senderInNews,
  tidyPopup,
  toastPictureFile,
  toastPictureOwner,
  TitleNews,
  UnreadCounter
} from '../src/main/services/alertRules';
import type { AppWindow } from '../src/main/services/appHost';

describe('telling calls from messages', () => {
  it.each([
    'Cuộc gọi thoại đến',
    'Cuộc gọi video từ Lan',
    'Lan đang gọi cho bạn',
    'Incoming voice call',
    'Lan is calling you'
  ])('sees a call in "%s"', (text) => expect(isCallText('Lan', text)).toBe(true));

  it.each([
    'Cuộc gọi nhỡ',
    'Bạn đã bỏ lỡ cuộc gọi video nhỡ của Lan',
    'Missed voice call',
    'Mai gọi lại cho anh nhé',
    'Call me later',
    ''
  ])('sees no call in "%s"', (text) => expect(isCallText('Lan', text)).toBe(false));
});

describe('titles', () => {
  it('reads the message a site blinks in its title', () => {
    expect(newsFromTitle('(2) Lan messaged you')).toBe('Lan messaged you');
    expect(newsFromTitle('Lan đã gửi tin nhắn cho bạn')).toBe('Lan đã gửi tin nhắn cho bạn');
    expect(newsFromTitle('(3) Facebook')).toBe('');
    expect(newsFromTitle('Home / X')).toBe('');
  });

  it('does not count what was unread before the page opened', () => {
    const counter = new UnreadCounter(0);
    expect(counter.update(3, 2_000)).toBe(false);
    expect(counter.update(4, 45_000)).toBe(false);
    expect(counter.update(5, 80_000)).toBe(true);
    counter.restart(90_000);
    expect(counter.update(6, 135_000)).toBe(false);
    expect(counter.update(7, 170_000)).toBe(true);
  });

  it('counts once while the title blinks, and again after it was read', () => {
    const counter = new UnreadCounter(-90_000);
    let news = 0;
    for (let at = 20_000; at < 30_000; at += 2_000) {
      if (counter.update(1, at)) news += 1;
      if (counter.update(0, at + 1_000)) news += 1;
    }
    expect(news).toBe(1);
    // Read on the phone: the count stays down for a while.
    counter.update(0, 31_000);
    expect(counter.update(1, 40_000)).toBe(true);
  });

  it('starts over once the user has looked', () => {
    const counter = new UnreadCounter(-90_000);
    expect(counter.update(5, 20_000)).toBe(true);
    counter.seen(0);
    expect(counter.update(1, 21_000)).toBe(true);
  });
});

describe('news from titles', () => {
  const lan = 'Lan đã nhắn tin cho bạn';
  /** Blinks the titles in turns, one a second; returns what was told and when. */
  const blink = (news: TitleNews, titles: [string, number][], from: number, to: number): [string, number][] => {
    const told: [string, number][] = [];
    for (let at = from, i = 0; at < to; at += 1_000, i += 1) {
      const text = news.update(...titles[i % titles.length], at);
      if (text !== null) told.push([text, at]);
    }
    return told;
  };

  it('tells a message once, however long it blinks', () => {
    const news = new TitleNews(-90_000);
    expect(blink(news, [['Facebook', 0]], 16_000, 20_000)).toEqual([]);
    expect(blink(news, [[lan, 0], ['(1) Facebook', 1]], 20_000, 300_000)).toEqual([[lan, 20_000]]);
  });

  it('does not take a slow blink for something new', () => {
    const news = new TitleNews(-90_000);
    news.update(lan, 0, 20_000);
    news.update('(1) Facebook', 1, 21_000);
    news.update(lan, 0, 30_000);
    expect(news.update('(1) Facebook', 1, 40_000)).toBeNull();
  });

  it('names the sender again when the same person writes again', () => {
    const news = new TitleNews(-90_000);
    blink(news, [[lan, 0], ['(1) Facebook', 1]], 20_000, 40_000);
    // Read on the phone meanwhile.
    expect(blink(news, [['Facebook', 0]], 40_000, 50_000)).toEqual([]);
    expect(blink(news, [['(1) Facebook', 1], [lan, 0]], 50_000, 80_000)).toEqual([['', 50_000], [lan, 51_000]]);
    expect(blink(news, [['(1) Facebook', 1], [lan, 0]], 80_000, 90_000)).toEqual([]);
    expect(blink(news, [['(2) Facebook', 2], [lan, 0]], 90_000, 120_000)).toEqual([[lan, 90_000]]);
  });

  it('tells two people apart', () => {
    const news = new TitleNews(-90_000);
    blink(news, [[lan, 0], ['(1) Facebook', 1]], 20_000, 40_000);
    const both: [string, number][] = [[lan, 0], ['Mai đã nhắn tin cho bạn', 0], ['(2) Facebook', 2]];
    expect(blink(news, both, 40_000, 200_000)).toEqual([['Mai đã nhắn tin cho bạn', 41_000]]);
  });

  it('says that there is more when no title names anyone', () => {
    const news = new TitleNews(-90_000);
    expect(blink(news, [['(1) Facebook', 1]], 20_000, 30_000)).toEqual([['', 20_000]]);
  });

  it('names who writes even right after the page was opened', () => {
    const news = new TitleNews(0);
    expect(blink(news, [['(1) Facebook', 1]], 30_000, 40_000)).toEqual([]);
    expect(blink(news, [[lan, 0], ['(2) Facebook', 2]], 40_000, 70_000)).toEqual([[lan, 40_000]]);
  });

  it('leaves out what the user has seen', () => {
    const news = new TitleNews(-90_000);
    news.seen(lan, 0, 20_000);
    news.seen('(1) Facebook', 1, 21_000);
    expect(blink(news, [[lan, 0], ['(1) Facebook', 1]], 22_000, 60_000)).toEqual([]);
  });
});

describe('what Zalo and Telegram leave behind when they notify', () => {
  const popup: AppWindow = {
    hwnd: 2,
    pid: 1,
    className: 'Chrome_WidgetWin_1',
    title: '',
    width: 352,
    height: 86,
    visible: true,
    style: 0
  };

  it('names the process', () => {
    expect(toastPictureOwner('scoped_dir1234_5678\\1357.png')).toBe(1234);
    expect(toastPictureOwner('scoped_dir1234_5678')).toBe(0);
    expect(toastPictureOwner('zTemp\\1.png')).toBe(0);
  });

  it('is a small window, unlike the main one', () => {
    expect(isZaloPopup(popup, 1, 1)).toBe(true);
    expect(isZaloPopup({ ...popup, width: 528, height: 129 }, 1, 1.5)).toBe(true);
    expect(isZaloPopup({ ...popup, visible: false }, 1, 1)).toBe(false);
    expect(isZaloPopup({ ...popup, width: 47, height: 26 }, 1, 1)).toBe(false);
    expect(isZaloPopup({ ...popup, width: 380, height: 520 }, 1, 1)).toBe(false);
    expect(isZaloPopup(popup, 2, 1)).toBe(false);
  });

  it("tells Telegram's pop-up from its other windows", () => {
    const telegram: AppWindow = { ...popup, className: 'Qt6121QWindowToolSaveBits', width: 320, height: 80 };
    expect(isTelegramPopup(telegram, 1, 1)).toBe(true);
    expect(isTelegramPopup({ ...telegram, width: 480, height: 150 }, 1, 1.5)).toBe(true);
    expect(isTelegramPopup({ ...telegram, height: 36 }, 1, 1)).toBe(false);
    expect(isTelegramPopup({ ...telegram, className: 'Qt6121QWindowIcon' }, 1, 1)).toBe(false);
    expect(isTelegramPopup({ ...telegram, className: 'Qt6121QWindowToolTipSaveBits' }, 1, 1)).toBe(false);
    expect(isTelegramPopup({ ...telegram, visible: false }, 1, 1)).toBe(false);
    expect(isTelegramPopup(telegram, 2, 1)).toBe(false);
  });

  it('is only worth a picture once something is drawn', () => {
    const pixels = Buffer.alloc(40 * 10 * 4, 255);
    expect(hasContent({ width: 40, height: 10, pixels })).toBe(false);
    for (let i = 0; i < pixels.length; i += 1) pixels[i] = (i * 31) % 251;
    expect(hasContent({ width: 40, height: 10, pixels })).toBe(true);
  });
});

describe('who wrote', () => {
  it.each([
    ['Lan Anh đã nhắn tin cho bạn', 'Lan Anh', 'Đã nhắn tin cho bạn'],
    ['Lan đã gửi cho bạn một ảnh', 'Lan', 'Đã gửi cho bạn một ảnh'],
    ['Lan nhắn tin cho bạn', 'Lan', 'Nhắn tin cho bạn'],
    ['Mai Le messaged you', 'Mai Le', 'Messaged you'],
    ['Mai sent you a photo', 'Mai', 'Sent you a photo']
  ])('is told apart from what in "%s"', (news, name, text) =>
    expect(senderInNews(news)).toEqual({ name, text })
  );

  it('may not be known', () => expect(senderInNews('Bạn có tin nhắn mới')).toBeNull());
});

describe("the picture in another app's notification", () => {
  const whatsApp = '5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App';
  const local = 'C:\\Users\\a\\AppData\\Local';

  it('is found wherever apps keep it', () => {
    expect(toastPictureFile('D:\\a b\\1.png', 'com.vng.zalo', '')).toBe('D:\\a b\\1.png');
    expect(toastPictureFile('file:///D:/a%20b/1.png', 'com.vng.zalo', '')).toBe('D:\\a b\\1.png');
    expect(toastPictureFile('ms-appdata:///local/ContactPictures/c%201.png', whatsApp, local)).toBe(
      `${local}\\Packages\\5319275A.WhatsAppDesktop_cv1g1gvanyjgm\\LocalState\\ContactPictures\\c 1.png`
    );
  });

  it('is never looked for anywhere else', () => {
    for (const source of ['', 'https://a.b/c.png', 'ms-appx:///logo.png', '\\\\pc\\c\\1.png']) {
      expect(toastPictureFile(source, whatsApp, local)).toBeNull();
    }
    expect(toastPictureFile('ms-appdata:///local/../../x.png', whatsApp, local)).toBeNull();
    expect(toastPictureFile('ms-appdata:///local/%2e%2e/%2e%2e/x.png', whatsApp, local)).toBeNull();
  });

  it('tells which Zalo it belongs to', () => {
    const home = 'D:\\Data\\_zalo-native\\zalo_1';
    expect(isInFolder('d:\\data\\_zalo-native\\zalo_1\\Temp\\scoped_dir1_2\\3.png', home)).toBe(true);
    expect(isInFolder('D:\\Data\\_zalo-native\\zalo_12\\Temp\\3.png', home)).toBe(false);
    expect(isInFolder('C:\\3.png', home)).toBe(false);
  });
});

describe("the picture of an app's own pop-up", () => {
  const [width, height] = [120, 60];
  const paint = (color: (x: number, y: number) => number): Buffer => {
    const pixels = Buffer.alloc(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) pixels.writeUInt32LE(color(x, y), (y * width + x) * 4);
    }
    return pixels;
  };
  const colorsIn = (pixels: Buffer): Set<number> => {
    const colors = new Set<number>();
    for (let at = 0; at < pixels.length; at += 4) colors.add(pixels.readUInt32LE(at));
    return colors;
  };

  it('loses its black rim and its close button', () => {
    const isCross = (x: number, y: number): boolean => x >= 100 && x < 110 && x - 100 === y - 8;
    const tidy = tidyPopup(
      {
        width,
        height,
        pixels: paint((x, y) =>
          x >= 117 || y >= 58 ? 0xff000000 : isCross(x, y) ? 0xff808080 : 0xffffffff
        )
      },
      1
    );
    expect([tidy.width, tidy.height]).toEqual([117, 58]);
    expect([...colorsIn(tidy.pixels)]).toEqual([0xffffffff]);
  });

  it('keeps a corner that has more in it', () => {
    const pixels = paint((x, y) => 0xff000000 + x * 2 + y * 0x300 + 0x404040);
    expect(tidyPopup({ width, height, pixels }, 1).pixels.equals(pixels)).toBe(true);
  });
});

describe('the notification itself', () => {
  const content = { title: 'Cửa hàng · Zalo', lines: ['Lan', 'Chào'], silent: false, call: false };

  it('shows the account first, with its round picture', () => {
    const xml = buildToastXml({ ...content, avatarUrl: 'file:///D:/a%20b.png' });
    expect(xml).toContain('<image placement="appLogoOverride" hint-crop="circle" src="file:///D:/a%20b.png"/>');
    expect(xml.match(/<text>.*?<\/text>/g)).toEqual([
      '<text>Cửa hàng · Zalo</text>',
      '<text>Lan</text>',
      '<text>Chào</text>'
    ]);
    expect(xml).not.toContain('<audio');
  });

  it('keeps whatever people write from breaking it', () => {
    const xml = buildToastXml({
      ...content,
      lines: ['<b>"Lan" & \'co\'</b>\u0000\u001b', `😀${'á'.repeat(900)}`]
    });
    expect(xml).toContain('<text>&lt;b&gt;&quot;Lan&quot; &amp; &apos;co&apos;&lt;/b&gt;</text>');
    expect(xml).toContain(`<text>😀${'á'.repeat(299)}</text>`);
  });

  it('has the sender in a part of its own', () => {
    const xml = buildToastXml({
      ...content,
      lines: ['Có tin nhắn mới'],
      sender: { name: 'Lan & Mai', text: 'Chào', pictureUrl: 'file:///D:/s.png' }
    });
    expect(xml).toMatch(/<text>Có tin nhắn mới<\/text><group>.*D:\/s\.png.*Lan &amp; Mai<\/text>.*Chào<\/text><\/subgroup><\/group><\/binding>/);
  });

  it('stays on the screen for a call, without ringing itself', () => {
    const xml = buildToastXml({ ...content, silent: true, call: true });
    expect(xml).toContain('scenario="incomingCall"');
    expect(xml).toContain('activationType="system"');
    expect(xml).toContain('<audio silent="true"/>');
  });
});
