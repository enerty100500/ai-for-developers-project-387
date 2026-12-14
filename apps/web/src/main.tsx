import React from "react";
import { createRoot } from "react-dom/client";
import { BookingPage } from "./BookingPage.js";
import { OwnerPage } from "./OwnerPage.js";
import { SiteHeader } from "./SiteHeader.js";
import "./styles.css";

function LandingPage() {
  return (
    <div className="site-page">
      <SiteHeader />
      <main className="landing-layout">
        <div className="intro">
          <p className="eyebrow">Запись без регистрации</p>
          <h1>Созвонитесь <span>в удобное время</span></h1>
          <p className="intro-description">
            «Календарь звонков» помогает договориться о встрече без переписки о времени.
            Гость выбирает подходящий формат и свободный слот. Для записи достаточно имени и email.
          </p>
          <a className="booking-link" href="/booking">
            Записаться
            <span aria-hidden="true">→</span>
          </a>
          <p className="booking-note">Выберите формат встречи и удобное время для записи.</p>
          <p className="booking-note"><a href="/owner">Календарь владельца</a></p>
        </div>

        <section className="booking-guide" aria-labelledby="booking-guide-heading">
          <h2 id="booking-guide-heading">Как работает запись</h2>
          <ol className="booking-steps">
            <li>
              <h3>Выберите формат встречи</h3>
              <p>Например, короткий звонок на 15 минут или встречу на 30 минут.</p>
            </li>
            <li>
              <h3>Найдите свободное время</h3>
              <p>Календарь покажет свободные слоты в часовом поясе владельца.</p>
            </li>
            <li>
              <h3>Подтвердите встречу</h3>
              <p>Укажите имя и email, проверьте дату и время и подтвердите запись.</p>
            </li>
          </ol>
        </section>
      </main>
    </div>
  );
}

function App() {
  if (window.location.pathname === "/owner") {
    return <OwnerPage />;
  }

  if (window.location.pathname === "/booking") {
    return <BookingPage />;
  }

  return <LandingPage />;
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
