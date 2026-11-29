import { Topbar } from '../../components/toolbar/topbar';
import { docDrawing } from '../undo/undo';
import { connect } from 'react-redux';

const mapStateToProps = (state: docDrawing) => {
  return {
    canOpenExamples: state.altStore.loginState === 3,
    hasExampleExplanation: !!state.altStore.exampleExplanation && !state.docStore.present.editSymbol && !state.docStore.present.editLibrary,
    exampleExplanationVisible: state.altStore.exampleExplanationVisible,
    user: state.altStore.user,
    projectOpen: !!state.schematicTabs?.projectRoot,
    file: state.altStore.file,
    saveNeeded:
      state.docStore.present.drawingVersion !== state.altStore.savedVersion,
  };
};

const TopbarContainer = connect(mapStateToProps)(Topbar);

export default TopbarContainer;
