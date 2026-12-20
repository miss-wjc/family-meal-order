/**
 * 埋点统一入口（PRD 第 2 节 / F-53）。
 * 事件名规范：小写 snake_case；失败事件以 _fail 结尾并带 errCode。
 * 落库走 RPC track_event（仅本人可写，不暴露读权限）；同时输出到 console 供 vConsole 查看。
 * 任何埋点失败都不得阻断业务。
 */
const { cloud } = require('./cloud');

function currentPageRoute() {
  try {
    const pages = getCurrentPages();
    const top = pages && pages.length ? pages[pages.length - 1] : null;
    return top && top.route ? top.route : '';
  } catch (error) {
    return '';
  }
}

function track(event, props) {
  const payload = Object.assign(
    {
      page: currentPageRoute(),
      result: 'ok',
    },
    props || {}
  );

  try {
    console.info('[analytics]', JSON.stringify({ event, ts: Date.now(), ...payload }));
  } catch (error) {
    // 忽略日志异常
  }

  try {
    Promise.resolve(
      cloud.database.rpc('track_event', { p_event: event, p_props: payload })
    )
      .then((res) => {
        if (res && res.error) {
          console.warn('[analytics] track_event failed', event, res.error.code || 'UNKNOWN');
        }
      })
      .catch(() => {
        console.warn('[analytics] track_event network error', event);
      });
  } catch (error) {
    // 忽略埋点异常
  }
}

module.exports = { track };
