/**
 * 輸入提供者工廠（SPEC §8）。
 */

import type { InputConfig, PlayerInputProvider, PlayerInputSource } from '../types/input';
import { createGamepadProvider } from './gamepad';
import { createKeyboardProvider } from './keyboard';
import type { InputEnv } from './keyboard';
import { createTouchProvider } from './touch';

export function createInputProvider(
  source: PlayerInputSource,
  inputConfig: InputConfig,
  env: InputEnv,
): PlayerInputProvider {
  switch (source.kind) {
    case 'keyboard': {
      const layout = inputConfig.keyboardLayouts[source.layoutId];
      return createKeyboardProvider(source, layout, env, inputConfig.targetSwitch?.keyboard);
    }
    case 'gamepad':
      return createGamepadProvider(source, inputConfig.gamepad, env, inputConfig.targetSwitch?.gamepad);
    case 'touch':
      if (!env.touch) {
        throw new Error('createInputProvider: source kind "touch" requires env.touch (createTouchController).');
      }
      return createTouchProvider(env.touch);
    case 'ai':
    case 'none':
      throw new Error(
        `createInputProvider does not support source kind "${source.kind}". Use PveController for AI or neutralInput for none.`,
      );
  }
}
