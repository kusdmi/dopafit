import calories from "../assets/journal/calories.webp";
import creatine from "../assets/journal/creatine.webp";
import measurements from "../assets/journal/measurements.webp";
import onlineClients from "../assets/journal/online-clients.webp";
import plateau from "../assets/journal/plateau.webp";
import progression from "../assets/journal/progression.webp";
import progressPhoto from "../assets/journal/progress-photo.webp";
import protein from "../assets/journal/protein.webp";
import sets from "../assets/journal/sets.webp";
import split from "../assets/journal/split.webp";

export const progressionCover = progression;

// Обложка по заголовку статьи. Без обложки карточка показывает цветной круг рубрики.
export const articleCovers: Record<string, string> = {
  "Прогрессия нагрузок: как расти без застоя": progression,
  "Сколько белка нужно в день: простой расчёт": protein,
  "Как правильно делать замеры тела": measurements,
  "Креатин: зачем нужен и как принимать": creatine,
  "Как вести клиентов онлайн без хаоса": onlineClients,
  "Сплит Push / Pull / Legs: разбор схемы": split,
  "Дефицит калорий: как худеть без срывов": calories,
  "Зачем фотографировать прогресс и как это делать": progressPhoto,
  "Сколько подходов делать на массу": sets,
  "Как избежать застоя в тренировках": plateau,
};
