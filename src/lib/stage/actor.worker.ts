import type { Command } from "./actor";
import { Creature } from "./creature";

let actor: Creature;
self.onmessage = async ({ data }: MessageEvent<Command>) => {
  if ("canvas" in data) {
    try {
      actor = new Creature(data.canvas);
      await actor.load(data.model);
      self.postMessage("ready");
    } catch {
      self.postMessage("unavailable");
    }
  } else if ("portrait" in data) {
    const { width, height } = data.size;
    try {
      const canvas = new OffscreenCanvas(width, height);
      actor.photograph(data.portrait, canvas.getContext("2d")!, { width, height, x: 0, y: 0 });
      const image = canvas.transferToImageBitmap();
      data.port.postMessage(image, [image]);
    } catch {
      data.port.postMessage(null);
    } finally {
      data.port.close();
    }
  } else {
    actor.draw(data);
    self.postMessage("drawn");
  }
};
