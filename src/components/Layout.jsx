import { useEffect, useState } from 'react';
import { Outlet } from 'react-router-dom';
import CartSidebar from './CartSidebar';
import Footer from './Footer';
import LiveChatWidget from './LiveChatWidget';
import Navbar from './Navbar';
import SitePopup from './SitePopup';

export default function Layout() {
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [popup, setPopup] = useState(null);

  useEffect(() => {
    const openCart = () => setIsCartOpen(true);
    const handlePopup = (event) => {
      setPopup(event.detail || null);
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('open-shoesx-cart', openCart);
      window.addEventListener('shoesx-popup', handlePopup);
    }

    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('open-shoesx-cart', openCart);
        window.removeEventListener('shoesx-popup', handlePopup);
      }
    };
  }, []);

  useEffect(() => {
    if (!popup?.id) return undefined;

    const timeoutId = window.setTimeout(() => {
      setPopup((current) => (current?.id === popup.id ? null : current));
    }, Number(popup.duration) > 0 ? Number(popup.duration) : 3200);

    return () => window.clearTimeout(timeoutId);
  }, [popup]);

  return (
    <div className="min-h-screen bg-white text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <Navbar onCartOpen={() => setIsCartOpen(true)} />
      <main className="mx-auto w-full max-w-7xl px-4 pb-16 pt-28 sm:px-6 lg:px-8">
        <Outlet />
      </main>
      <Footer />
      <CartSidebar open={isCartOpen} onClose={() => setIsCartOpen(false)} />
      <SitePopup popup={popup} onClose={() => setPopup(null)} />
      <LiveChatWidget />
    </div>
  );
}
