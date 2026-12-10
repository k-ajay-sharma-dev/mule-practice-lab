// The Brightmart web shop (/shop/*) and phone app (/phone) in a tab of their own, as a customer sees them: nothing of
// the lab is around them. They work on the same practice environment as Anypoint Platform, so what is done here shows
// there and in the systems.
import { useEffect } from 'react'
import { useShop } from './useShop.js'
import WebShop from './WebShop.jsx'
import MobileApp from './MobileApp.jsx'
import LiveTrace from './LiveTrace.jsx'
import { useTraffic } from './useTraffic.js'

export default function StandaloneApp({ appId }) {
  const { state, act, orders, stock, sor, failSignIn } = useShop()
  useTraffic()
  const phone = appId === 'phone'
  // the shop sets the title of each of its pages; the phone app has one
  useEffect(() => {
    if (!phone) return undefined
    const before = document.title
    document.title = 'Brightmart app'
    return () => {
      document.title = before
    }
  }, [phone])
  return (
    <>
      {phone ? (
        <main className="bm-phone-stage">
          <MobileApp auth={{ state, fail: failSignIn }} onAction={(op) => act({ ...op, channel: 'mobile' })} orders={orders} stock={stock} sor={sor} />
        </main>
      ) : (
        <div className="bm-shop-page">
          <WebShop auth={{ state, fail: failSignIn }} onAction={act} orders={orders} stock={stock} sor={sor} />
        </div>
      )}
      <LiveTrace app={phone ? 'phone' : 'shop'} />
    </>
  )
}
