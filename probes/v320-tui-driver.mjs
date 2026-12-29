// V3.2.0 H0 真实读取 TUI 接缝：验证 Pi setWidget 与 ctx.ui.custom(overlay) 可在真实终端显示。
export default function v320TuiDriver(pi) {
  pi.registerCommand('v320-ui-widget', {
    description: 'Show an H0 probe widget above the editor',
    async handler(_args, ctx) {
      if (typeof ctx.ui?.setWidget === 'function') {
        ctx.ui.setWidget('v320-probe', ['V320_WIDGET_LINE_1', 'V320_WIDGET_LINE_2'], { placement: 'aboveEditor' });
        ctx.ui.notify?.('V320_WIDGET_SHOWN', 'info');
      } else {
        ctx.ui?.notify?.('V320_WIDGET_API_UNAVAILABLE', 'error');
      }
    },
  });
  pi.registerCommand('v320-ui-overlay', {
    description: 'Show an H0 probe overlay',
    async handler(_args, ctx) {
      if (typeof ctx.ui?.custom !== 'function') {
        ctx.ui?.notify?.('V320_OVERLAY_API_UNAVAILABLE', 'error');
        return;
      }
      await ctx.ui.custom(
        (_tui, _theme, _keybindings, done) => ({
          render: () => ['V320_OVERLAY_TOP', 'V320_OVERLAY_ROW', 'V320_OVERLAY_BOTTOM', 'press q to close'],
          handleInput: (data) => {
            if (data === 'q' || data === '\x1b') done('closed');
          },
        }),
        { overlay: true, overlayOptions: { anchor: 'center', width: 40 } },
      );
    },
  });
}
