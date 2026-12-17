import FaqPage from "../../components/FaqPage";
import { UNSEEN_SECTIONS } from "./data";

export default function UnseenFAQ() {
  return <FaqPage sections={UNSEEN_SECTIONS} site="unseen" />;
}
