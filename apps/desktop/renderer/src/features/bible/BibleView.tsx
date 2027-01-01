import { useBible } from '../../stores/bible';
import { BookNavigator } from './BookNavigator';
import { Reader } from './Reader';
import { Results } from './Results';
import { SearchBar } from './SearchBar';
import { SidePanel } from './SidePanel';

export function BibleView() {
  const searching = useBible((s) => s.results !== null || s.searchError !== null);
  return (
    <div className="flex h-full flex-col">
      <SearchBar />
      <div className="flex min-h-0 flex-1"><BookNavigator />{searching ? <Results /> : <Reader />}<SidePanel /></div>
    </div>
  );
}
