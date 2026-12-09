/******************************************************************
 MIT License http://www.opensource.org/licenses/mit-license.php
 Author Mora <qiuzhongleiabc@126.com> (https://github.com/qiu8310)
*******************************************************************/

import { CustomAttr, LanguageConfig } from '../../common/src/dev/config'
import { Component } from '../../common/src'

// https://developers.weixin.qq.com/miniprogram/dev/framework/view/wxml/event.html
const EVENT_ATTRS: CustomAttr[] = [
  { name: 'touchstart' },
  { name: 'touchmove' },
  { name: 'touchcancel' },
  { name: 'touchend' },
  { name: 'tap' },
  { name: 'longpress', since: '1.5.0' },
  { name: 'longtap' },
  { name: 'transitionend' },
  { name: 'animationstart' },
  { name: 'animationiteration' },
  { name: 'animationend' },
  { name: 'touchforcechange', desc: ['在支持 3D Touch 的 iPhone 设备，重按时会触发'], since: '1.9.90' },
]
const BASE_ATTRS: CustomAttr[] = [
  { name: 'id' },
  { name: 'class' },
  { name: 'style', desc: ['组件的内联样式'] },
  { name: 'hidden', desc: ['组件是否隐藏'] },
  { name: 'mark:', desc: [
    '事件标记数据',
    '[Wechat Document Reference](https://developers.weixin.qq.com/miniprogram/dev/framework/view/wxml/event.html#mark)'
  ], since: '2.7.1' },
  // 无障碍访问 a11y
  { name: "aria-hidden", since: "2.7.1"},
  { name: "aria-role", since: "2.7.1"},
  { name: "aria-label", since: "2.7.1"},
  { name: "aria-checked", since: "2.7.1"},
  { name: "aria-disabled", since: "2.7.1"},
  { name: "aria-describedby", since: "2.7.1"},
  { name: "aria-expanded", since: "2.7.1"},
  { name: "aria-haspopup", since: "2.7.1"},
  { name: "aria-selected", since: "2.7.1"},
  { name: "aria-required", since: "2.7.1"},
  { name: "aria-orientation", since: "2.7.1"},
  { name: "aria-valuemin", since: "2.7.1"},
  { name: "aria-valuemax", since: "2.7.1"},
  { name: "aria-valuenow", since: "2.7.1"},
  { name: "aria-readonly", since: "2.7.1"},
  { name: "aria-multiselectable", since: "2.7.1"},
  { name: "aria-controls", since: "2.7.1"},
  { name: "tabindex", since: "2.7.1"},
  { name: "aria-labelledby", since: "2.7.1"},
  { name: "aria-orientation", since: "2.7.1"},
  { name: "aria-modal", since: "2.7.1"},
  { name: "aria-live", since: "2.7.1"},
  { name: "aria-atomic", since: "2.7.1"},
  { name: "aria-relevant", since: "2.7.1"}
]

const WXS_COMPONENT: Component = {
  name: 'wxs',
  desc: ['模板中的 wxs 模块'],
  docLink: 'https://developers.weixin.qq.com/miniprogram/dev/framework/view/wxs',
  attrs: [{ name: 'src' }, { name: 'module' }],
}
const WX_SUB_ATTRS: CustomAttr[] = [
  { name: 'if', addBrace: true },
  { name: 'elif', addBrace: true },
  { name: 'else', boolean: true },
  { name: 'for', addBrace: true },
  { name: 'key' },
  { name: 'for-item' },
  { name: 'for-index' },
]

export { LanguageConfig }
export interface Languages {
  [language: string]: LanguageConfig
}
export const Languages: Languages = {
  native: {
    id: 'wxml',
    baseAttrs: BASE_ATTRS,
    event: {
      prefixes: ['bind:', 'catch:', 'capture-bind:', 'capture-catch:', 'mut-bind:'],
      modifiers: [],
      attrs: EVENT_ATTRS,
    },
    custom: {
      'wx:': {
        modifiers: [],
        attrs: [...WX_SUB_ATTRS],
      },
    },
    components: [WXS_COMPONENT],
    noBasicAttrsComponents: ['wxs', 'template'],
  },
}
